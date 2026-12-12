# Implementation Plan (`docs/implementation-plan.md`)

> **Rule:** Implementation proceeds milestone by milestone. Each milestone must pass its verification & testing criteria before moving to the next.

---

## Milestone 1: Backend Foundation, Database & Meeting REST API
**Dependencies:** Planning documents approved.

### Scope
- Scaffold `backend/` with FastAPI, SQLAlchemy 2.x, Pydantic v2, `pytest`, and `.env.example`.
- Implement SQLite engine with WAL mode, foreign keys, and `busy_timeout` PRAGMAs (`app/database.py`).
- Implement `Meeting` and `Participant` ORM models (`app/models/`).
- Implement `meeting_service.py`:
  - Unique 10-digit `meeting_code` & URL-safe `invite_token` generation.
  - Cryptographic `host_secret` generation & SHA-256 verification.
  - Instant meeting creation, scheduled meeting creation, upcoming/recent listing, lookup/validation, and lifecycle transitions (`scheduled`, `active`, `ended`, `expired`, `cancelled`).
- Implement REST endpoints in `routers/meetings.py` (`POST /meetings`, `POST /meetings/schedule`, `GET /meetings`, `GET /meetings/lookup`, `POST /meetings/{code}/join`, `GET /health`).

### Testing Criteria
- `pytest` suite passes for:
  - Creating instant & scheduled meetings; verifying `host_secret` is returned once and never exposed on subsequent `GET` calls.
  - Validating past schedule times / invalid durations return `400`.
  - Lookup by formatted `meeting_code` (`842-910-3341`), unformatted `meeting_code`, and `invite_token`.
  - Joining with valid/invalid `X-Host-Secret` sets `is_host` accurately (and ignores any client-provided `is_host`).
  - Ended, expired, and cancelled meetings return `410`; unstarted scheduled meetings reject non-host join with `409`.

---

## Milestone 2: WebSocket Room Manager, Host Controls & LiveKit Token Service
**Dependencies:** Milestone 1 complete.

### Scope
- Implement `realtime/room_manager.py` and `routers/ws.py` (`/ws/meetings/{meeting_code}`):
  - Token authentication on WS connect.
  - `room_state`, `participant_joined`, `participant_updated`, `participant_left`, heartbeat `ping`/`pong`.
  - Reconnection handling via `client_session_id` without duplicate participant entries.
- Implement host control REST & WS actions:
  - `mute-all`, `mute` single participant, `remove` participant (blocks rejoin), `end` meeting for all, `delete` scheduled meeting.
- Implement `services/livekit_service.py` using `livekit-api` Python SDK to mint participant JWTs (with graceful fallback when `LIVEKIT_*` env vars are unset).

### Testing Criteria
- `pytest` WebSocket integration tests pass:
  - Two clients connect to the same room; joining/leaving/mute updates broadcast in real time.
  - Non-host attempting `mute-all`, `remove`, or `end` via REST or WS is rejected with `403`.
  - Host `remove` disconnects target WS and prevents rejoin (`403 PARTICIPANT_REMOVED`).
  - Host `end` broadcasts `meeting_ended` and blocks subsequent joins (`410`).

---

## Milestone 3: Frontend Foundation & Zoom-Replica Dashboard
**Dependencies:** Milestone 1 complete (Milestone 2 can run in parallel or sequentially).

### Scope
- Scaffold `frontend/` with Next.js (App Router, TypeScript), Tailwind CSS, `lucide-react`, and customized `shadcn/ui` primitives matching Zoom's exact design tokens (`#0E72ED`, `#2D8CFF`, `#FF742E`, `#FFFFFF`, `#F7F8FA`, `#E5E7EB`).
- Build Zoom's exact **Page-by-Page Dashboard UI**:
  1. **Top Navigation Bar:** Neutral app wordmark/icon on left, `Home`, `Meetings`, `Schedule` tabs in center, user display-name badge/avatar (editable, defaults to `"Guest"`) on right.
  2. **Home View (Zoom Workplace Layout):**
     - Left column: 2×2 signature action grid — **New Meeting** (`#FF742E` tile + dropdown chevron for Copy ID), **Join** (`#0E72ED`), **Schedule** (`#0E72ED`), **Share Screen** (`#0E72ED`, triggers quick join/share flow).
     - Right column: Live clock & date banner card + **Upcoming & Recent Meetings** list with `Start`, `Join`, `Copy Invitation`, and `Cancel` actions, plus Loading skeletons, Empty state, and Error retry state.
  3. **Meetings Tab:** Full list of Upcoming and Recent meetings with detail inspector pane (Meeting ID, Invite Link copy button, Description, Duration, Status badge).
  4. **Schedule Meeting Modal / View:** Replicates Zoom's Schedule Meeting dialog (Topic, Date, Start Time, Duration dropdown, Timezone display, Description, Save/Cancel buttons).
  5. **Join Meeting Modal & `/join/[identifier]` Pre-Join Screen:** Meeting ID / Link input, **Display Name** prompt (required), audio/video toggle checkboxes ("Don't connect to audio", "Turn off my video"), live camera preview, and `Join` CTA.

### Testing Criteria
- All dashboard flows tested end-to-end against running FastAPI backend:
  - Create instant meeting -> copies invite link & navigates to room.
  - Schedule meeting -> persists in SQLite -> appears in Upcoming list after page reload.
  - Join via Meeting ID or `/join/{invite_token}` -> validates meeting -> prompts for display name -> handles invalid/ended/expired/cancelled/not-started meetings with Zoom-styled error states.
- Visual inspection at `1440px`, `1024px`, and `375px` viewports; compare against Zoom Web/Workplace layout.

---

## Milestone 4: Zoom-Replica Meeting Room, Real-Time Sync & LiveKit Media
**Dependencies:** Milestones 2 and 3 complete.

### Scope
- Build the dark-mode **Zoom Meeting Room (`/room/[meetingCode]`)**:
  - **Top Bar:** Meeting Info popover (Meeting ID, Host, Invite Link + Copy button), View switcher (`Gallery` / `Speaker`), Fullscreen toggle.
  - **Video Grid:** Responsive Gallery layout (1×1, 2×1, 2×2, 3×2, etc.) and Speaker layout with active speaker `#23B559` border, avatar initials fallback when camera is off, bottom-left name pill with muted mic badge (`#E02828`) and `(Host)` tag.
  - **Bottom Control Toolbar (`#1C1F24`):**
    - `Mute` / `Unmute` + audio device selector chevron.
    - `Start Video` / `Stop Video` + camera selector chevron.
    - `Participants (N)` toggle button.
    - `Share Screen` (`#23B559` green icon) using LiveKit screen share track.
    - `Host Controls` menu (visible only to verified host: `Mute All`, `End Meeting for All`).
    - `Leave` / `End` red pill button (`#E02828`) with Zoom-style confirmation popover (`Leave Meeting` vs `End Meeting for All` for host).
  - **Collapsible Participants Side Panel:** Live participant list, `(Host)` / `(You)` tags, live mic/cam indicators, per-participant host actions (`Mute`, `Remove`), bottom `Mute All` and `Invite` buttons.
- Connect `useMeetingSocket` (FastAPI WS) + `@livekit/components-react` / `livekit-client` (LiveKit SFU), with automatic reconnect and clean handling of `host_muted_all`, `kicked`, and `meeting_ended` events.

### Testing Criteria
- Multi-tab / multi-browser test:
  - 2+ participants join the same room with distinct display names; both see each other's live video/audio (when LiveKit is configured) and real-time participant list updates.
  - Toggling mute/video updates the bottom-left tile badge and Participants panel in real time.
  - Host clicks `Mute All` -> non-host mics mute immediately + toast notification shown.
  - Host removes a participant -> participant is disconnected and sees "Removed by host" screen; cannot rejoin.
  - Host ends meeting -> all participants see "Meeting ended by host" screen.
  - Refreshing a participant tab reconnects cleanly without duplicating the tile.

---

## Milestone 5: Visual Polish, Responsive QA & Deployment Readiness
**Dependencies:** Milestone 4 complete.

### Scope
- Side-by-side visual audit of Dashboard, Schedule Dialog, Pre-Join Screen, and Meeting Room against Zoom's real UI (spacing, colors, typography, hover/focus states, responsive mobile drawer/toolbar).
- Add production deployment configs:
  - `backend/Dockerfile` & `railway.toml` / start command (`uvicorn app.main:app --host 0.0.0.0 --port $PORT --workers 1`).
  - `frontend/next.config.*` & `.env.example` files for Vercel (`NEXT_PUBLIC_API_URL`, `NEXT_PUBLIC_WS_URL`) and Railway (`DATABASE_URL=sqlite:////data/app.db`, `ALLOWED_ORIGINS`, `LIVEKIT_*`).
- Run full backend `pytest` suite and frontend `npm run build` + `npm run lint` + end-to-end verification.

### Testing Criteria
- Zero TypeScript errors, zero ESLint errors, `next build` succeeds cleanly.
- Full `pytest` suite passes 100%.
- Live E2E walkthrough passes on desktop and mobile viewports.
