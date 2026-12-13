# Technical Reference

Detailed database schema, authentication model, protocol specifications, and REST API contracts moved out of the root [README.md](../README.md).

**Contents:** [Database Schema (ERD)](#database-schema-erd) | [Meeting Lifecycle](#meeting-lifecycle) | [Auth & Security Model](#auth--security-model) | [Join, WS & LiveKit Flows](#join-ws--livekit-flows) | [Claim Workspace Flow](#claim-workspace-flow) | [API Reference](#api-reference) | [WebSocket Protocol](#websocket-protocol) | [Repository Layout](#repository-layout)

---

## Database Schema (ERD)

All timestamps are stored in **UTC** and serialized as ISO-8601 strings ending in `Z`. Additive startup migrations (`init_db()` → `_ensure_auth_columns()`) preserve existing SQLite rows without table rebuilds.

```mermaid
erDiagram
    users ||--o{ user_sessions : "has sessions"
    users ||--o{ meetings : "owns (nullable)"
    users ||--o{ participants : "joins as (nullable)"
    meetings ||--o{ participants : "contains"
    meetings ||--o{ chat_messages : "stores"
    participants ||--o{ chat_messages : "sends"
    participants ||--o{ chat_messages : "receives (DM nullable)"

    users {
        string id PK
        string name
        string email UK "lowercase, indexed"
        string password_hash "Argon2id (64 MiB)"
        bool is_active "deactivation only in v1"
        bool email_verified
        datetime created_at
        datetime updated_at
    }

    user_sessions {
        string id PK
        string user_id FK
        string session_token_hash UK "peppered SHA-256"
        string csrf_token_hash "peppered SHA-256"
        string user_agent
        datetime created_at
        datetime last_used_at "throttled 300s"
        datetime expires_at "14-day absolute TTL"
        datetime revoked_at "nullable"
    }

    meetings {
        string id PK
        string meeting_code UK "10-digit numeric"
        string invite_token UK "URL-safe token"
        string title
        string description
        string meeting_type "instant | scheduled"
        string status "scheduled | active | ended | expired | cancelled"
        string host_display_name
        string host_secret_hash "peppered SHA-256"
        string owner_workspace_hash "nullable, indexed"
        string owner_user_id FK "nullable, indexed"
        datetime scheduled_start_at
        int duration_minutes
        bool is_locked
        bool waiting_room_enabled
        string chat_permission
        bool allow_screen_share
        bool allow_reactions
        bool allow_unmute
        bool allow_video
        bool allow_rename
        datetime started_at
        datetime ended_at
        datetime last_activity_at
        datetime created_at
        datetime updated_at
    }

    participants {
        string id PK
        string meeting_id FK
        string user_id FK "nullable, indexed"
        string display_name
        string client_session_id "unique per meeting"
        string participant_token_hash "peppered SHA-256"
        string rejoin_token_hash "peppered SHA-256"
        string join_replay_hash "idempotent retry proof"
        int session_generation "CAS versioned"
        datetime session_issued_at
        datetime disconnected_at
        string device_key_hash "domain-separated SHA-256"
        bool is_host
        bool hand_raised
        string status "waiting | joined | left | removed"
        bool is_muted
        bool is_video_on
        datetime joined_at
        datetime left_at
        datetime last_seen_at
    }

    chat_messages {
        string id PK
        string meeting_id FK
        string sender_participant_id FK
        string recipient_participant_id FK "nullable (NULL = group chat)"
        string content
        datetime created_at
    }
```

---

## Meeting Lifecycle

Lifecycle transitions are enforced server-side on reads, lookups, joins, host actions, and background sweeps.

```mermaid
stateDiagram-v2
    [*] --> active : Create Instant Meeting
    [*] --> scheduled : Schedule Meeting

    scheduled --> active : Host starts meeting\n(valid X-Host-Secret or owner cookie)
    scheduled --> cancelled : Host cancels\n(DELETE /api/v1/meetings/:code)
    scheduled --> expired : Past start + duration + 60m grace

    active --> ended : Host ends meeting for all\nOR max duration exceeded (default 30m)
    active --> expired : 0 joined participants\n& idle > 24 hours

    ended --> [*] : Read-only history\n(host/owner can DELETE /history)
    expired --> [*] : Read-only history\n(host/owner can DELETE /history)
    cancelled --> [*] : Read-only history\n(host/owner can DELETE /history)
```

---

## Auth & Security Model

- **Password hashing:** Argon2id (`time_cost=2, memory_cost=65536, parallelism=1`) with a dummy hash check on unknown emails to equalize timing.
- **Anti-enumeration:** Login returns generic `401 "Invalid email or password."` for unknown email, wrong password, or deactivated account; duplicate signup returns `409 Conflict`.
- **Session cookies:** `zw_session` is host-only (`HttpOnly; Secure; SameSite=Lax; Path=/`, `Domain` omitted), proxied via Next.js `/api/v1/:path*` rewrites.
- **CSRF & Origin checks:** Session-bound `csrf_token` is returned in JSON and stored only in memory (not `localStorage`/`sessionStorage`). Mutating requests validate `Origin` and `X-CSRF-Token`.
- **Rate limiting:** In-memory sliding-window limiter keyed by email and rightmost `X-Forwarded-For` hop behind Railway's proxy.
- **Host authorization:** Frontend `is_host` flags are never trusted. Privileged actions require one of:
  1. Verified account owner session cookie (`meeting.owner_user_id == user.id`),
  2. Valid `X-Host-Secret` matching `meeting.host_secret_hash`, or
  3. Valid `Authorization: Bearer <participant_token>` for a `joined` participant with `is_host = True` in SQLite.
- **Secrets isolation:** `LIVEKIT_API_SECRET`, `HOST_AUTH_PEPPER`, and `SESSION_TOKEN_SECRET` live only in backend environment variables.

```mermaid
sequenceDiagram
    participant B as Browser
    participant V as Vercel (/api/v1/* rewrite)
    participant F as FastAPI
    participant D as SQLite

    B->>V: POST /api/v1/auth/login (email, password)
    V->>F: Forward request + Origin
    F->>F: Validate Origin + Rate Limit (rightmost XFF hop)
    F->>D: Lookup user by normalized email
    F->>F: Verify Argon2id (or dummy hash if missing)
    F->>D: Insert user_session (hashed session + hashed CSRF, 14d TTL)
    F-->>V: 200 { user, csrf_token } + Set-Cookie: zw_session (HttpOnly)
    V-->>B: Same-origin cookie stored; csrf_token kept in memory only

    Note over B,F: Subsequent Mutation (e.g. Create Meeting / Update Profile)
    B->>V: POST /api/v1/meetings (Cookie: zw_session, X-CSRF-Token)
    V->>F: Proxy same-origin request
    F->>F: Validate Origin + Session + CSRF
    F->>D: Insert meeting with owner_user_id
    F-->>B: 201 Created
```

---

## Join, WS & LiveKit Flows

- **Tab-collision protection:** `BroadcastChannel` handshake assigns every open tab a unique `client_session_id` using `crypto.randomUUID()` / `crypto.getRandomValues()`.
- **Atomic CAS credential rotation:** Reclaiming an existing participant increments `session_generation` via a conditional SQLite `UPDATE`, supporting idempotent retries within the replay window (`join_attempt_id` + proof).
- **WebSocket first-frame auth:** Tokens are never placed in query strings; the client sends `{ type: "auth", participant_token }` immediately after connecting.
- **Generation-scoped LiveKit identities:** Media identities include `session_generation`, allowing the background reconciler to remove stale tracks and sync host media policies (`allow_unmute`, `allow_video`, `allow_screen_share`).

```mermaid
sequenceDiagram
    participant Tab as Browser Tab
    participant API as FastAPI REST
    participant WS as FastAPI WebSocket
    participant LK as LiveKit Cloud

    Tab->>Tab: BroadcastChannel collision guard\n(unique client_session_id)
    Tab->>API: POST /api/v1/meetings/:code/join\n(X-Workspace-Key, optional X-Host-Secret / Cookie)
    API->>API: Validate lifecycle, lock, removal\n(device_key_hash + user_id), CAS generation
    API-->>Tab: participant_token, rejoin_token, livekit.{url, token}

    Tab->>WS: Connect wss://.../ws/meetings/:code
    Tab->>WS: First frame: { type: "auth", participant_token }
    WS-->>Tab: Authenticated room snapshot & chat history

    Tab->>LK: Connect with short-lived participant JWT
    LK-->>Tab: Remote audio/video/screen tracks
```

---

## Claim Workspace Flow

Explicit migration allowing a signed-in user to move meetings created as a guest in the current browser into their account.

```mermaid
flowchart TD
    A["User checks confirmation box\nin Settings -> Account"] --> B["POST /api/v1/auth/claim-workspace\n{ confirm: true } + Cookie + X-CSRF-Token + X-Workspace-Key"]
    B --> C{"Valid Origin,\nSession, CSRF,\nconfirm & WS key?"}
    C -- No --> D["Reject (400 / 401 / 403)"]
    C -- Yes --> E["Select meetings WHERE\nowner_workspace_hash == ws_hash\nAND owner_user_id IS NULL"]
    E --> F{"Any rows?"}
    F -- No --> G["Return { claimed_count: 0 }\n(idempotent)"]
    F -- Yes --> H["Atomic update per row:\nowner_user_id = user.id\nowner_workspace_hash = NULL\nrotate host_secret_hash to fresh random hash"]
    H --> I["Commit transaction\n(active participants stay connected)"]
    I --> J["Return { claimed_count: N }\nFrontend refreshes meeting lists"]
```

---

## API Reference

### Authentication (`/api/v1/auth`)

| Method | Endpoint | Auth | Purpose |
| :--- | :--- | :--- | :--- |
| `POST` | `/signup` | Origin + Rate limit | Create account (`409` on duplicate email), set `zw_session` cookie, return `csrf_token`. |
| `POST` | `/login` | Origin + Rate limit | Authenticate with generic `401`, set `zw_session` cookie, return `csrf_token`. |
| `POST` | `/logout` | Cookie + Origin + CSRF | Revoke server session, clear cookie. |
| `GET` | `/me` | Cookie | Hydrate current user and rotate CSRF token for the session. |
| `PATCH` | `/me` | Cookie + Origin + CSRF | Update authenticated user's display name. |
| `POST` | `/change-password` | Cookie + Origin + CSRF | Verify current password, update Argon2id hash, revoke all prior sessions, issue fresh session. |
| `POST` | `/claim-workspace` | Cookie + Origin + CSRF + `X-Workspace-Key` | Explicitly transfer unclaimed guest workspace meetings (`{ "confirm": true }`). |

### Meetings & Host Controls (`/api/v1/meetings`)

| Method | Endpoint | Auth | Purpose |
| :--- | :--- | :--- | :--- |
| `POST` | `/` | Account Cookie+CSRF **or** `X-Workspace-Key` | Create instant `active` meeting and issue one-time `host_secret`. |
| `POST` | `/schedule` | Account Cookie+CSRF **or** `X-Workspace-Key` | Schedule future UTC meeting with room policy options. |
| `GET` | `/` | Account Cookie **or** `X-Workspace-Key` | List scoped `upcoming` and `recent` meetings (`filter`, `limit`). |
| `GET` | `/lookup` | Public (optional Cookie / `X-Host-Secret`) | Validate meeting by 10-digit code or `invite_token`. |
| `POST` | `/{code}/join` | `X-Workspace-Key` (+ optional Cookie / `X-Host-Secret`) | Join or start scheduled meeting; supports atomic rejoin & replay protection. |
| `DELETE` | `/{code}` | Owner Cookie+CSRF **or** `X-Host-Secret` | Cancel a `scheduled` meeting. |
| `DELETE` | `/{code}/history` | Owner / WS Key / `X-Host-Secret` | Permanently delete a terminal (`ended`/`expired`/`cancelled`) meeting. |
| `POST` | `/{code}/mute-all` | Host | Mute all non-host participants (WS + LiveKit). |
| `POST` | `/{code}/participants/{id}/mute` | Host | Mute a single participant (WS + LiveKit). |
| `POST` | `/{code}/participants/{id}/remove` | Host | Mark `removed`, invalidate token, kick WS & LiveKit. |
| `POST` | `/{code}/participants/{id}/admit` | Host | Admit a waiting-room participant and issue LiveKit JWT. |
| `POST` | `/{code}/participants/{id}/lower-hand` | Host | Lower a specific participant's raised hand. |
| `POST` | `/{code}/lower-all-hands` | Host | Lower all raised hands. |
| `PATCH` | `/{code}/settings` | Host | Update lock, waiting room, chat, and media permissions (syncs LiveKit). |
| `POST` | `/{code}/end` | Host | End meeting for all, close WS room, delete LiveKit room. |
| `GET` | `/{code}/chat` | `Bearer participant_token` | Retrieve authorized public + own private chat history. |

### System & Webhooks

| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/health` | Readiness check (`status`, `database`, `livekit_configured`). |
| `POST` | `/api/v1/livekit/webhook` | HMAC-verified LiveKit room/participant event ingestion. |

---

## WebSocket Protocol

Endpoint: `wss://<backend>/ws/meetings/{meeting_code}`

- **Client → Server:** First-frame `auth` (`participant_token`), `heartbeat`, `media_state`, `chat_message` (group or DM `recipient_participant_id`), `reaction`, `raise_hand`, `rename`.
- **Server → Client:** `room_state`, `participant_joined`, `participant_left`, `participant_updated`, `host_muted_all`, `force_mute`, `kicked`, `admitted`, `meeting_settings_updated`, `chat_message`, `reaction`, `hand_state_updated`, `meeting_ended`.
- **Reconnect Strategy:** Exponential backoff (counter resets only after a stable connection period), followed by REST `/join` credential refresh using the stored `rejoin_token`.

---

## Repository Layout

```text
/
├── AGENTS.md                        # Persistent coding standards & conventions
├── README.md                        # Project overview & setup
├── railway.toml                     # Railway deployment configuration
├── docs/                            # Architecture, DB, API, hybrid auth & UX specs
├── backend/
│   ├── Dockerfile                   # Single-worker Uvicorn container (repo-root context)
│   ├── requirements.txt             # FastAPI, SQLAlchemy, argon2-cffi, livekit-api, pytest
│   ├── .env.example
│   ├── app/
│   │   ├── main.py                  # App factory, CORS, lifespan sweeps, routers
│   │   ├── config.py                # Pydantic Settings
│   │   ├── database.py              # SQLite WAL engine & idempotent migrations
│   │   ├── models/                  # user, user_session, meeting, participant, chat_message
│   │   ├── schemas/                 # auth & meeting Pydantic v2 schemas
│   │   ├── routers/                 # auth, meetings, ws, livekit_webhook
│   │   ├── services/                # auth, meeting, host, chat, livekit, session_tokens,
│   │   │                            # media_enforcement, media_reconciler, errors
│   │   └── realtime/                # RoomManager (in-memory WS state)
│   └── tests/                       # Pytest unit & integration tests
└── frontend/
    ├── next.config.ts               # Same-origin /api/v1/:path* rewrite proxy
    ├── vitest.config.ts
    ├── .env.example
    └── src/
        ├── app/                     # /, /welcome, /login, /signup, /calendar,
        │                            # /meetings, /schedule, /join, /join/[identifier],
        │                            # /room/[meetingCode]
        ├── contexts/                # AuthContext
        ├── components/              # auth, dashboard, layout, meeting-room, ui
        ├── hooks/                   # useMeetingSocket, useLiveKitRoom
        ├── lib/                     # api.ts, storage.ts, formatters.ts, tabSessionGuard.ts, videoEffects.ts
        ├── types/                   # auth.ts, meeting.ts
        └── __tests__/               # Vitest unit & component tests
```
