# High-Level Architecture (`docs/architecture.md`)

## 1. Architectural Overview

The application follows a **cleanly separated client–server modular monolith**:

- **Frontend (Next.js + TypeScript + Tailwind CSS + shadcn/ui)** deployed on **Vercel**.
- **Backend (Python FastAPI + SQLAlchemy + Pydantic)** deployed as a single modular service on **Railway**.
- **Database (SQLite)** stored on a **Railway Persistent Volume** (`/data/app.db`) with WAL mode enabled.
- **Real-Time Room State & Host Controls:** FastAPI WebSockets (`/ws/meetings/{meeting_code}`).
- **Real-Time Audio, Video & Screen Share:** **LiveKit Cloud** (managed SFU), with short-lived participant JWTs minted exclusively by FastAPI.

```text
+-------------------------------------------------------------------+
|                        USER BROWSER                               |
|  Next.js App (Vercel)                                             |
|  - Zoom-Replica Dashboard & Meeting Room UI                       |
|  - LiveKit Client SDK (@livekit/components-react / livekit-client)|
|  - WebSocket Client (Room events, participant list, host actions) |
+--------------+-----------------------+----------------------------+
               | HTTPS REST            | WSS (/ws/meetings/{code})
               | (/api/v1/...)         |
               v                       v
+-------------------------------------------------------------------+
|                  FASTAPI MODULAR MONOLITH (Railway)               |
|  +------------------+  +-------------------+  +----------------+  |
|  | Meetings &       |  | Host Auth &       |  | LiveKit Token  |  |
|  | Schedule Service |  | Token Validation  |  | Service        |  |
|  +--------+---------+  +---------+---------+  +-------+--------+  |
|           |                      |                    |           |
|           v                      v                    |           |
|  +-----------------------------------------+          |           |
|  | SQLAlchemy ORM + SQLite (/data/app.db)  |          |           |
|  +-----------------------------------------+          |           |
|  +-----------------------------------------+          |           |
|  | WebSocket Room Manager (In-Memory State)|          |           |
|  +-----------------------------------------+          |           |
+-------------------------------------------------------+-----------+
                                                        |
                                   LiveKit JWT (HTTPS)  |
                                                        v
                                        +---------------------------+
                                        |   LiveKit Cloud (SFU)     |
                                        |   - Audio / Video Tracks  |
                                        |   - Screen Sharing        |
                                        |   - Active Speaker / TURN |
                                        +---------------------------+
```

---

## 2. Backend Module Responsibilities

Inside `backend/app/`, the modular monolith is organized by clear domain boundaries:

| Module | Responsibility |
| :--- | :--- |
| `config.py` | Environment variable loading (`DATABASE_URL`, `ALLOWED_ORIGINS`, `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `APP_BASE_URL`). |
| `database.py` | SQLAlchemy engine setup, SQLite `PRAGMA journal_mode=WAL` & `foreign_keys=ON`, session dependency. |
| `models/` | ORM definitions for `Meeting` and `Participant`. |
| `schemas/` | Pydantic v2 request/response validation and serialization. |
| `services/meeting_service.py` | Meeting ID/code generation, invitation token creation, lifecycle checks (`scheduled`, `active`, `ended`, `expired`, `cancelled`), and host secret hashing/verification. |
| `services/livekit_service.py` | Generates signed LiveKit participant JWTs (`RoomJoin`, `canPublish`, `canSubscribe`, `roomAdmin` when host) and optionally calls LiveKit Server API for hard server-side mute/kick. |
| `realtime/room_manager.py` | Tracks active WebSocket connections per `meeting_code`, handles joins/leaves/reconnect grace periods, and broadcasts real-time participant updates and host commands (`mute_all`, `participant_removed`, `meeting_ended`). |
| `routers/meetings.py` | REST endpoints for creating instant meetings, scheduling meetings, listing upcoming/recent meetings, validating/joining, and host management. |
| `routers/ws.py` | WebSocket endpoint for real-time room synchronization. |

---

## 3. Media Communication Evaluation: Native WebRTC vs. LiveKit

A core architectural decision is how to deliver real-time audio, video, and screen sharing within our internship deadline and Vercel + Railway deployment constraints.

| Criterion | Native WebRTC (P2P Mesh + Custom Signaling) | LiveKit Integration (Managed SFU) |
| :--- | :--- | :--- |
| **Multi-party Scaling** | Poor (Mesh requires $N-1$ upstream connections per user; degrades above 3–4 users). | Excellent (SFU receives 1 upstream per user and forwards selectively; supports 10+ users smoothly). |
| **Railway Deployment Reality** | **High risk:** Railway does **not** support inbound UDP ports. Self-hosting a TURN/STUN or SFU on Railway requires complex TCP-only workarounds or external paid TURN servers. | **Zero infra friction:** LiveKit Cloud (free Build tier) handles SFU, STUN/TURN, and ICE over managed global edge nodes. FastAPI only mints JWTs. |
| **Reconnection & Device Switching** | Must manually handle ICE restarts, SDP renegotiation, glare conditions, and track replacement. | Built into `livekit-client` SDK (automatic ICE restart, adaptive bitrate, active speaker detection). |
| **Host Controls (Mute All / Kick)** | Purely client-side honor system unless you build a custom media server. | Authoritative: FastAPI + LiveKit Server SDK can enforce `mute_published_track` and `remove_participant` at the SFU level, backed by our WebSocket events. |
| **Development Time** | 1–2+ weeks of fragile WebRTC debugging across browsers/NATs. | 1–2 days to integrate cleanly with deterministic behavior. |

### Recommendation
**Use LiveKit Cloud (with `livekit-server-sdk` in FastAPI and `livekit-client` / `@livekit/components-react` in Next.js) for media**, paired with **FastAPI WebSockets for authoritative room state, chat/events, and instant host UI synchronization**.

*Graceful Degradation:* If `LIVEKIT_*` environment variables are not configured in a local test environment, the backend still operates fully for meeting management, WebSocket participant presence, and host controls, while the meeting room displays a clear local-preview / media-unconfigured banner rather than crashing.

---

## 4. Host Authorization Design (Without Conventional Login)

The assignment does not require user accounts or login, yet requires: *"Never trust frontend-provided host permissions. Design host authorization carefully, even without conventional login."*

### Mechanism: Cryptographic `host_secret`
1. **Issuance:** When a user creates an instant meeting (`POST /api/v1/meetings`) or schedules a meeting (`POST /api/v1/meetings/schedule`), the backend generates:
   - A human-friendly **9–11 digit Meeting Code** (e.g., `842-910-3341`, stored normalized as `8429103341`)
   - A URL-safe **Invitation Token** (e.g., 16-byte `secrets.token_urlsafe(16)`) for `/join/{invite_token}`
   - A high-entropy **Host Secret** (`secrets.token_urlsafe(32)`).
2. **Storage & Trade-off Analysis:**
   - The backend stores **only** `SHA-256(host_secret)` in `meetings.host_secret_hash`. The plaintext `host_secret` is returned **once** in the creation response.
   - **Chosen Client Storage (`localStorage` scoped by `meeting_code`):** The frontend stores `host_secret` under `host_secret_{meeting_code}` in `localStorage`.
     - *Why not `sessionStorage`?* `sessionStorage` is wiped when a tab closes, which breaks host authority for scheduled meetings reopened hours or days later.
     - *Why not HTTP-only cookies?* Our frontend (Vercel) and backend (Railway) are deployed on separate origins; cross-origin `SameSite=None; Secure` cookies are increasingly blocked by modern browsers (e.g., Safari ITP, Chrome third-party cookie restrictions).
     - *Trade-off:* `localStorage` is readable by same-origin JavaScript, so we enforce strict React/JSX escaping (no `dangerouslySetInnerHTML`) and CSP headers to mitigate XSS.
   - **Invitation links never contain `host_secret`.** Anyone joining via link or meeting code without the matching `host_secret` is strictly a regular participant.
3. **Verification:**
   - On `POST /api/v1/meetings/{code}/join`, if `X-Host-Secret` matches `host_secret_hash` via `hmac.compare_digest`, the backend assigns `is_host = True` on the `Participant` record and issues a `participant_token` + LiveKit JWT with host privileges.
   - On every privileged action (`mute-all`, `remove-participant`, `end-meeting`, `cancel`), the backend verifies the `participant_token` (or `X-Host-Secret`) against the database—never trusting any `is_host` boolean from the client.

---

## 5. Meeting Lifecycle, Joining Rules & Removal Semantics

### 5.1 Deterministic Lifecycle States
A meeting transitions through five deterministic states:
- `scheduled`: Created for a future `scheduled_start_at`.
  - **Host Early Start:** The verified host (via `X-Host-Secret`) may start a `scheduled` meeting at any time prior to its expiration window. Joining as host transitions `status` → `active` and sets `started_at` and `last_activity_at`.
  - **Participant Joining:** Non-host participants **cannot** activate a `scheduled` meeting. If a participant attempts to join before the host starts it, the backend returns `409 Conflict` (`MEETING_NOT_STARTED`, *"Waiting for the host to start this meeting"*).
- `active`: Instant meeting (active immediately on creation) or scheduled meeting started by the host.
- `ended`: Explicitly ended by the host (`End Meeting for All`). Subsequent join attempts return `410 Gone` (`MEETING_ENDED`).
- `cancelled`: A `scheduled` meeting cancelled by the host before starting. Subsequent lookup/join attempts return `410 Gone` (`MEETING_CANCELLED`).
- `expired`:
  - **Scheduled meetings (unstarted):** If the host does not start the meeting by `scheduled_start_at + duration_minutes + 60 minutes` (grace window), it transitions to `expired`.
  - **Active meetings (instant or started):** Transitions to `expired` when there are **0 `joined` participants** AND `now() > last_activity_at + 24 hours` (for instant meetings where nobody joins, `last_activity_at` equals `created_at`). Active calls with connected participants never expire mid-meeting.
  - Subsequent join attempts return `410 Gone` (`MEETING_EXPIRED`).

### 5.2 Participant Removal Semantics & Known Limitation
- When the host removes a participant, the backend marks `participant.status = 'removed'`, sets `left_at = now()`, **clears/invalidates `participant_token_hash`**, disconnects their WebSocket (`4003`), and removes them from LiveKit.
- **Token Non-Reuse:** Any subsequent REST or WebSocket call using the removed participant's `participant_token` is rejected immediately (`403 PARTICIPANT_REMOVED` / WS `4003`), and any rejoin with the same `client_session_id` is blocked.
- **Known Limitation (No Accounts):** Because authentication is not required, `client_session_id` is browser-storage scoped; a removed user who clears browser storage or opens an incognito window receives a new `client_session_id` and could rejoin with a new identity. Full user/IP bans are outside the non-authenticated scope.

---

## 6. Exact Zoom UI/UX Replica Specification

Per the project's non-negotiable visual requirement, every screen replicates Zoom's actual web/workplace interface while avoiding Zoom's trademarked logo:

### 6.1 Color Tokens & Typography
- **Font:** `Inter` (closest web equivalent to Zoom's `Lato` / `Almaden Sans` / system sans-serif stack), crisp tabular numerals for meeting IDs and clocks.
- **Dashboard (Light Mode — Default):**
  - Top Header Bar: `#FFFFFF` with `1px solid #E5E7EB` bottom border, `56px` height.
  - Navigation Tabs (centered/left): `Home`, `Meetings`, `Schedule` (active tab underlined/highlighted in `#0E72ED` with `#EBF3FE` pill tint).
  - Primary Action Blue: `#0E72ED` (hover `#0B5ED7`), Secondary Action Blue: `#2D8CFF`.
  - New Meeting Tile: `#FF742E` (hover `#F0641E`) rounded square (`64px × 64px`, `16px` radius) with white camera icon.
  - Join / Schedule / Share Tiles: `#0E72ED` rounded squares (`64px × 64px`, `16px` radius) with white icons.
  - Right Panel (Upcoming & Recent Meetings): `#F7F8FA` / `#FFFFFF` card with live clock banner (Zoom's signature top-right clock + date header) and chronological meeting list with `Start` (`#0E72ED`) and `Copy Invitation` buttons.
- **Meeting Room (Dark Mode — Zoom Workplace Standard):**
  - Canvas Background: `#131619`
  - Video Tile Background: `#22252A` with `8px` radius, `2px solid #23B559` or `#FFCC00` active speaker border.
  - Name Pill (bottom-left of each tile): `rgba(19, 22, 25, 0.72)` with red muted mic icon (`#E02828`) when muted and `Host` badge when applicable.
  - Top Info Bar: Subtle dark overlay showing green shield/info icon (Meeting ID, Invite Link copy, Host indicator), View toggle (`Speaker` / `Gallery`), and `Recording/Live` status.
  - Bottom Control Toolbar (`#1C1F24`, `68px` height):
    - **Left:** `Mute / Unmute` (with chevron), `Start / Stop Video` (with chevron).
    - **Center:** `Participants` (with live count badge), `Chat` (optional/lightweight or disabled tooltip), `Share Screen` (Zoom green `#23B559` icon), `More` / `Host Controls` (when host: `Mute All`, `Lock/End`).
    - **Right:** `End` / `Leave` pill button (`#E02828`, white text).
  - **Right Side Panel (Collapsible, `320px` width, `#1C1F24` or `#FFFFFF`):** `Participants (N)` list with search bar, `(Host)` / `(You)` labels, live mic/cam status icons, hover actions for host (`Mute`, `Remove`), and bottom `Mute All` + `Invite` buttons.
