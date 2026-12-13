# Hybrid Authentication Architecture — Zoom Workplace

**Status:** Final Approved Architecture (Ready for Phase 1 Implementation — No Auth Code Modified Yet)  
**Scope:** Optional Account Mode (email + password, SQLite-backed) alongside existing Guest Mode  
**External Auth Providers:** None (no Supabase, Firebase, Clerk, or Auth0)  
**Deployment Targets:** Vercel (`https://zoom-workplace-iota.vercel.app`) + Railway (`https://zoom-workplace-production.up.railway.app`) + SQLite (`/data/app.db`) + LiveKit Cloud

### Approved Decisions
1. **Cookie Transport:** **Option A approved** — Vercel same-origin `/api/v1/:path*` rewrite proxy to Railway. Frontend REST client uses **relative `/api/v1` URLs**; cookies are **host-only** (`Domain` omitted), `HttpOnly; Secure; SameSite=Lax; Path=/`. WebSockets continue connecting directly to Railway via `wss://` using first-frame `participant_token`.
2. **Session TTL:** **14-day** absolute expiration for v1; no refresh endpoint.
3. **Email Verification & Password Reset:** Deferred until an email provider is selected.
4. **Duplicate Email UX:** Return **`409 Conflict`** on duplicate signup emails; keep `POST /api/v1/auth/login` strictly generic (`401 "Invalid email or password."`) with dummy Argon2 verify to prevent enumeration.
5. **Account Lifecycle:** Use **account deactivation (`is_active = False`)** for v1 — **no hard `DELETE` of `users`** so account-owned meetings and history are never orphaned. Future account deletion will require explicit meeting transfer or scheduled archive/purge confirmation.
6. **Branch Workflow:** Merge `feat/responsive-ui` (responsive + PiP) into `master` first before starting Phase 1.

---

## 1. Current Architecture Findings (Verified in Repository)

Inspection of the current `master` / `feat/responsive-ui` codebase confirms the following exact implementation:

### 1.1 Database Layer & Existing Schema
- **Tables (3 total, not 2):**
  - `meetings` (`backend/app/models/meeting.py`): `id`, `meeting_code` (10-digit unique), `invite_token` (unique), `title`, `description`, `meeting_type` (`instant` | `scheduled`), `status` (`scheduled` | `active` | `ended` | `expired` | `cancelled`), `host_display_name`, `host_secret_hash`, `owner_workspace_hash` (nullable), `scheduled_start_at`, `duration_minutes` (15–480), `started_at`, `ended_at`, `media_room_closed_at`, 8 host-controlled policy columns (`is_locked`, `waiting_room_enabled`, `chat_permission`, `allow_screen_share`, `allow_reactions`, `allow_unmute`, `allow_video`, `allow_rename`), `last_activity_at`, `created_at`, `updated_at`.
  - `participants` (`backend/app/models/participant.py`): `id`, `meeting_id` (FK → `meetings.id` ON DELETE CASCADE), `display_name`, `client_session_id` (unique per `meeting_id`), `participant_token_hash`, `rejoin_token_hash`, `device_key_hash`, `session_generation`, `session_issued_at`, `join_replay_hash`, `disconnected_at`, `is_host`, `status` (`waiting` | `joined` | `left` | `removed`), `is_muted`, `is_video_on`, `hand_raised`, `joined_at`, `left_at`, `last_seen_at`.
  - `chat_messages` (`backend/app/models/chat_message.py`): `id`, `meeting_id` (FK → `meetings.id`), `sender_participant_id` (FK → `participants.id`), `recipient_participant_id` (nullable FK → `participants.id`), `content`, `created_at`.
- **SQLite PRAGMAs (`backend/app/database.py`):** `journal_mode=WAL`, `synchronous=NORMAL`, `foreign_keys=ON`, `busy_timeout=5000`.
- **Migration Mechanism:** **No Alembic.** Uses idempotent startup migrations inside `init_db(target_engine)`:
  1. `Base.metadata.create_all(bind=target_engine)`
  2. `_ensure_meetings_workspace_column()` (adds `owner_workspace_hash` via `ALTER TABLE`)
  3. `_ensure_participant_security_columns()` (adds 7 participant columns + `media_room_closed_at` + 8 policy columns via `ALTER TABLE`)
  4. `_ensure_participant_waiting_status_constraint()` (table rebuild when legacy CHECK lacks `'waiting'`)
  5. `_repair_chat_messages_and_legacy_tables()` (repairs a prior SQLite `ALTER TABLE RENAME` FK-rewrite bug using `PRAGMA legacy_alter_table=ON`)

### 1.2 Current Security, Auth & Session Mechanisms
- **Meeting Ownership:** Scoped by browser-generated `X-Workspace-Key` stored as `meetings.owner_workspace_hash` (SHA-256 with `HOST_AUTH_PEPPER`). Required on `POST /api/v1/meetings`, `POST /api/v1/meetings/schedule`, `GET /api/v1/meetings`, and `POST /api/v1/meetings/{code}/join`.
- **Host Authority:** Established by cryptographically random `host_secret` (returned once on creation, stored in `localStorage` as `zoom_clone_host_secret_{code}`, hashed as `host_secret_hash`). Verified via `X-Host-Secret` or `Authorization: Bearer <participant_token>`.
- **Join & Rejoin Proof-of-Possession (`backend/app/services/session_tokens.py`):** Deterministic HMAC-SHA256 derivation using `SESSION_TOKEN_SECRET` (`rejoin|v1|...` and `participant|v1|...`), rotating `session_generation` on each non-replay join.
- **WebSocket Auth (`backend/app/routers/ws.py`):** First-frame authentication (`{"type": "auth", "payload": {"token": ..., "client_session_id": ...}}`) with 10s timeout; **no tokens in URL**. `_revalidate_ws_session()` checks meeting status and `participant_token_hash` before every incoming event.
- **LiveKit Auth:** Participant JWTs use identity `<participant_id>:<session_generation>` with `room_admin=False`.
- **Auto-End Policy (`backend/app/main.py` & `config.py`):** Active meetings auto-end after `default_meeting_max_duration_minutes=30` (background sweep every 30s).

### 1.3 Critical Findings & Architectural Conflicts
1. **Cross-Site Cookie Conflict (CRITICAL):**
   - Frontend (`https://zoom-workplace-iota.vercel.app`) and Backend (`https://zoom-workplace-production.up.railway.app`) are on **different eTLD+1 sites** (`vercel.app` and `railway.app` are both on the Public Suffix List).
   - `SameSite=Lax` cookies will **not** be sent on cross-site `fetch()` calls.
   - `CORSMiddleware` in `backend/app/main.py:79` currently sets **`allow_credentials=False`**.
   - `frontend/src/lib/api.ts:44` does **not** pass **`credentials: "include"`**.
   - **Resolution Required Before Implementation** (see Section 4.3).
2. **Missing Hashing Dependency:** `backend/requirements.txt` contains 8 packages and does **not** yet include `argon2-cffi`.
3. **No Email Infrastructure:** There is no SMTP/Resend/SES configuration in `config.py`. Email verification and password reset cannot send emails without adding an external email provider later.
4. **No Rate Limiting Layer:** Currently no login/signup rate limiter exists. Single-worker Railway deployment allows an in-memory sliding-window limiter (with optional SQLite audit/lockout table later if multi-instance scaling is ever added).
5. **SQLite `ALTER TABLE` Caution:** Always avoid unnecessary table rebuilds on `meetings` or `participants` because `chat_messages` references `participants.id`. New nullable columns (`owner_user_id`, `user_id`) can be added safely in-place.

---

## 2. Proposed Hybrid Authentication Architecture

The system operates with **two independent, coexisting access modes**:

| Capability | Guest Mode (Unchanged) | Account Mode (New) |
| :--- | :--- | :--- |
| Identity source | `X-Workspace-Key` + `client_session_id` | HttpOnly session cookie → `user_sessions` → `users` |
| Credential storage | `localStorage` (`workspace_key`, `host_secret_*`) & `sessionStorage` (`rejoin_*`) | **HttpOnly cookie only** (never in `localStorage`/`sessionStorage`) |
| Create / Schedule meeting | Sets `owner_workspace_hash`, returns `host_secret` | Sets `owner_user_id` (and optionally `owner_workspace_hash=NULL`) |
| Host authorization | `X-Host-Secret` or `participant_token` | Authenticated `owner_user_id == current_user.id` **or** `participant_token` |
| Meeting list history | Scoped to `owner_workspace_hash` | Scoped to `owner_user_id` (across all devices!) |
| Joining another user's meeting | By meeting ID / invite link + display name | Same link/ID; display name defaults to `user.name`; links `participants.user_id` |
| In-room auth (WS & LiveKit) | First-frame `participant_token` + `<id>:<gen>` | **Unchanged** — identical first-frame `participant_token` + `<id>:<gen>` |

### Guest vs. Authenticated Meeting Access Flow

```mermaid
flowchart TD
    A["User visits Zoom Workplace"] --> B{"Has valid HttpOnly\naccount session cookie?"}
    B -- Yes --> C["Account Mode\n(current_user loaded via GET /api/v1/auth/me)"]
    B -- No --> D["Guest Mode\n(uses existing X-Workspace-Key)"]

    C --> E["Create / Schedule Meeting"]
    D --> F["Create / Schedule Meeting"]
    E --> G["meetings.owner_user_id = user.id\n(host_secret_hash still generated internally\nfor legacy compatibility)"]
    F --> H["meetings.owner_workspace_hash = hash(workspace_key)\nhost_secret returned once to browser"]

    C --> I["Join Any Meeting"]
    D --> J["Join Any Meeting"]
    I --> K["POST /api/v1/meetings/{code}/join\nlinks participants.user_id = user.id\nis_host = true if owner_user_id == user.id"]
    J --> L["POST /api/v1/meetings/{code}/join\nparticipants.user_id = NULL\nis_host = true only if valid X-Host-Secret"]

    K --> M["Same In-Room Protocol\nWS first-frame auth + LiveKit <id>:<gen>"]
    L --> M
```

---

## 3. Proposed Final Database Schema

### 3.1 New Table: `users`

| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `VARCHAR(36)` | PK, UUID v4 | Matches existing UUID convention |
| `name` | `VARCHAR(60)` | NOT NULL | Display name (matches `host_display_name` length) |
| `email` | `VARCHAR(254)` | NOT NULL, UNIQUE, INDEX | Stored **lowercased & stripped** (RFC 5321 max length) |
| `password_hash` | `VARCHAR(255)` | NOT NULL | **Argon2id** encoded hash (`argon2-cffi`) |
| `is_active` | `BOOLEAN` | NOT NULL, DEFAULT `1` | Allows account deactivation without deleting history |
| `email_verified` | `BOOLEAN` | NOT NULL, DEFAULT `0` | Ready for future email verification flow |
| `created_at` | `DATETIME` | NOT NULL | UTC |
| `updated_at` | `DATETIME` | NOT NULL | UTC |

### 3.2 New Table: `user_sessions`

| Column | Type | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `VARCHAR(36)` | PK, UUID v4 | Internal session identifier |
| `user_id` | `VARCHAR(36)` | NOT NULL, FK → `users.id` ON DELETE CASCADE, INDEX | Owner account |
| `session_token_hash` | `VARCHAR(64)` | NOT NULL, UNIQUE, INDEX | `sha256(pepper + session_token)` — **never plaintext** |
| `csrf_token_hash` | `VARCHAR(64)` | NOT NULL | Bound CSRF secret hash (double-submit / header check) |
| `user_agent` | `VARCHAR(255)` | NULLABLE | Truncated for "Active sessions" visibility |
| `created_at` | `DATETIME` | NOT NULL | UTC |
| `last_used_at` | `DATETIME` | NOT NULL | Throttled update (e.g. every 5 min) |
| `expires_at` | `DATETIME` | NOT NULL, INDEX | Absolute expiration (e.g. 14 days) |
| `revoked_at` | `DATETIME` | NULLABLE | Set on logout / password change / forced revoke |

### 3.3 Additive Columns on Existing Tables (Zero Table Rebuilds)

**`meetings` (add 1 column + 1 index):**
- `owner_user_id` `VARCHAR(36) NULL` — FK/logical reference to `users.id` ON DELETE SET NULL, indexed (`ix_meetings_owner_user`).
  - *Note:* In SQLite, `ALTER TABLE meetings ADD COLUMN owner_user_id VARCHAR(36) REFERENCES users(id) ON DELETE SET NULL` is supported natively on SQLite 3.x when nullable with default `NULL`.
  - **Ownership Semantics:**
    - Legacy/guest meeting: `owner_user_id IS NULL`, `owner_workspace_hash IS NOT NULL` (or both `NULL` for pre-workspace legacy rows).
    - Account-owned meeting: `owner_user_id IS NOT NULL`, `owner_workspace_hash IS NULL`.
    - Claimed meeting (guest → account): `owner_user_id = user.id`, `owner_workspace_hash = NULL`, `host_secret_hash` rotated to an unexposed random value (revoking old guest host secret).
  - **Important:** Do **not** add a table-level `XOR` CHECK constraint on existing production SQLite without a tested rebuild, because legacy rows can have both columns `NULL`. Enforce the invariant at the service layer instead.

**`participants` (add 1 column + 1 index):**
- `user_id` `VARCHAR(36) NULL` — references `users.id` ON DELETE SET NULL, indexed (`ix_participants_user_id`).
  - Guest participant: `user_id IS NULL`.
  - Authenticated participant: `user_id = current_user.id`.

### 3.4 Entity Relationship Diagram

```mermaid
erDiagram
    USERS ||--o{ USER_SESSIONS : "has"
    USERS ||--o{ MEETINGS : "owns (nullable owner_user_id)"
    USERS ||--o{ PARTICIPANTS : "joins as (nullable user_id)"
    MEETINGS ||--o{ PARTICIPANTS : "contains"
    MEETINGS ||--o{ CHAT_MESSAGES : "has"
    PARTICIPANTS ||--o{ CHAT_MESSAGES : "sends"
    PARTICIPANTS ||--o{ CHAT_MESSAGES : "receives (optional DM)"

    USERS {
        varchar(36) id PK
        varchar(60) name
        varchar(254) email UK
        varchar(255) password_hash
        boolean is_active
        boolean email_verified
        datetime created_at
        datetime updated_at
    }

    USER_SESSIONS {
        varchar(36) id PK
        varchar(36) user_id FK
        varchar(64) session_token_hash UK
        varchar(64) csrf_token_hash
        varchar(255) user_agent
        datetime created_at
        datetime last_used_at
        datetime expires_at
        datetime revoked_at
    }

    MEETINGS {
        varchar(36) id PK
        varchar(12) meeting_code UK
        varchar(32) invite_token UK
        varchar(64) host_secret_hash
        varchar(64) owner_workspace_hash
        varchar(36) owner_user_id FK
        varchar(16) status
    }

    PARTICIPANTS {
        varchar(36) id PK
        varchar(36) meeting_id FK
        varchar(36) user_id FK
        varchar(64) client_session_id
        varchar(64) participant_token_hash
        varchar(64) rejoin_token_hash
        integer session_generation
        boolean is_host
    }

    CHAT_MESSAGES {
        varchar(36) id PK
        varchar(36) meeting_id FK
        varchar(36) sender_participant_id FK
        varchar(36) recipient_participant_id FK
        text content
    }
```

---

## 4. Authentication & Session Lifecycle

### 4.1 Password Hashing & Token Derivation
- **Library:** Add `argon2-cffi>=23.1.0` to `backend/requirements.txt`.
- **Algorithm:** Argon2id (`time_cost=2`, `memory_cost=65536` [64 MiB], `parallelism=1` — safe for single-worker Railway container RAM while strong against GPU cracking).
- **Session Token:** `secrets.token_urlsafe(32)` (256 bits of entropy). Database stores `sha256(HOST_AUTH_PEPPER + token)`.
- **CSRF Token:** `secrets.token_urlsafe(32)` issued alongside the session cookie (returned in JSON body / readable cookie) and stored hashed in `user_sessions.csrf_token_hash`. Verified via `X-CSRF-Token` header on all cookie-authenticated state-changing requests (`POST`, `PATCH`, `PUT`, `DELETE`).

### 4.2 Authentication Flow

```mermaid
sequenceDiagram
    participant B as Browser (Next.js)
    participant API as FastAPI Backend
    participant DB as SQLite (/data/app.db)

    B->>API: POST /api/v1/auth/signup {name, email, password}
    API->>API: Validate & normalize email, check rate limit
    API->>API: Hash password with Argon2id
    API->>DB: INSERT users + INSERT user_sessions (hashed token)
    API-->>B: 201 Created + Set-Cookie (HttpOnly, Secure, SameSite) + {user, csrf_token}

    B->>API: GET /api/v1/auth/me (cookie sent automatically)
    API->>DB: Lookup user_sessions by sha256(pepper + cookie)
    API->>DB: Verify revoked_at IS NULL AND expires_at > now AND user.is_active
    API-->>B: 200 OK {user, csrf_token}

    B->>API: POST /api/v1/auth/logout (Cookie + X-CSRF-Token)
    API->>DB: UPDATE user_sessions SET revoked_at = now
    API-->>B: 200 OK + Clear-Cookie
```

### 4.3 Approved Cookie Strategy: Vercel Same-Origin Proxy (Option A)
- Configure `rewrites()` in `frontend/next.config.ts` forwarding `/api/v1/:path*` → `https://zoom-workplace-production.up.railway.app/api/v1/:path*` (using an env var `API_PROXY_TARGET` defaulting to `NEXT_PUBLIC_API_URL` in dev).
- Update `frontend/src/lib/api.ts` so REST calls use **relative `/api/v1/...`** URLs in production (same-origin requests to Vercel).
- Set **host-only** session cookies (`Domain` attribute **omitted**): `HttpOnly; Secure; SameSite=Lax; Path=/`.
- **Verification requirement (Phase 3):** Explicitly verify against a Vercel preview/production deployment that:
  1. `Set-Cookie` headers from Railway are forwarded intact through the Vercel rewrite without stripping `HttpOnly`, `Secure`, or `SameSite=Lax`.
  2. Subsequent same-origin `fetch("/api/v1/auth/me")` calls attach the cookie in Chrome, Safari, and Firefox.
  3. WebSockets continue connecting directly to `wss://zoom-workplace-production.up.railway.app/ws/...` using first-frame `participant_token` (no WS proxy needed).

### 4.4 Origin Validation & Proxy-Safe Rate Limiting
- **Strict `Origin` Validation:** All auth endpoints (`signup`, `login`, `logout`, `change-password`, `claim-workspace`) and cookie-authenticated mutations validate the request `Origin` header (when present; required on browser mutations) against `settings.cors_origins` (rejecting mismatches with `403 ORIGIN_NOT_ALLOWED`). Note that behind Vercel's rewrite proxy, verify whether Vercel forwards the browser `Origin` or rewrites `Host`.
- **Rate Limiting Behind Railway's Proxy:** FastAPI receives client connections from Railway's reverse proxy, so `request.client.host` alone is the proxy IP. Configure a trusted-proxy IP helper that reads the rightmost untrusted IP from `X-Forwarded-For` (never blindly trusting the spoofable leftmost client value) when `APP_ENV=production`, paired with per-email buckets (`10 attempts / 5 min → 429 Retry-After`).

### 4.4 Session Expiration & Revocation
- **Default TTL:** 14 days absolute (`expires_at = created_at + 14 days`), no silent refresh tokens needed for v1 (`POST /auth/refresh` intentionally omitted to keep surface area minimal).
- **Logout:** Sets `revoked_at = utc_now()` on the current session row and clears the cookie.
- **Logout All Devices / Password Change:** Revokes all `user_sessions` rows where `user_id = current_user.id AND revoked_at IS NULL`.
- **Deactivated User (v1 Account Removal Policy):** `is_active = False` immediately rejects all existing sessions in `get_current_user()` while **preserving** all `meetings.owner_user_id`, `participants.user_id`, and `chat_messages` records (zero orphaned meetings). Hard `DELETE` of `users` rows is disallowed in v1.
- **Future Deletion / Transfer Policy:** A future account-deletion endpoint will require explicit user confirmation offering either (a) transferring scheduled/owned meetings to another account or (b) archiving/marking owned meetings terminal and anonymizing profile PII (`name`, `email`) while preserving referential integrity.

### 4.5 Email Verification & Password Reset (Deferred Scope)
SQLite does **not** send email. Implementing verified emails or self-service password reset requires adding an external transactional email provider (e.g., Resend, Postmark, AWS SES, or SMTP) plus two environment variables (`EMAIL_PROVIDER_API_KEY`, `EMAIL_FROM_ADDRESS`) and a short-lived hashed token table (`auth_action_tokens`). Both are cleanly deferred to a follow-up phase; `users.email_verified` is included now as `DEFAULT 0`.

---

## 5. API Endpoint Specifications

All new auth endpoints live under **`/api/v1/auth`** (matching the existing `/api/v1/meetings` prefix convention).

### 5.1 New Auth Endpoints (`backend/app/routers/auth.py`)

| Endpoint | Auth | Request Body | Success Response | Error Cases |
| :--- | :--- | :--- | :--- | :--- |
| `POST /api/v1/auth/signup` | Public (rate-limited, Origin-checked) | `{ "name": string (1–60), "email": string, "password": string (8–128) }` | `201`: `{ "user": UserPublic, "csrf_token": string }` + `Set-Cookie` | `400` validation error; **`409 Conflict`** on duplicate email (approved UX); `429` rate limited |
| `POST /api/v1/auth/login` | Public (rate-limited) | `{ "email": string, "password": string }` | `200`: `{ "user": UserPublic, "csrf_token": string }` + `Set-Cookie` | `401` `"Invalid email or password."` (identical for unknown email, wrong password, or inactive account); `429` rate limited |
| `POST /api/v1/auth/logout` | Cookie + `X-CSRF-Token` | empty | `200`: `{ "status": "ok" }` + `Clear-Cookie` | `401` unauthenticated; `403` invalid CSRF |
| `GET /api/v1/auth/me` | Cookie (optional endpoint or strict) | none | `200`: `{ "user": UserPublic, "csrf_token": string }` | `401` if no valid session (frontend treats `401` cleanly as Guest Mode) |
| `PATCH /api/v1/auth/me` | Cookie + `X-CSRF-Token` | `{ "name"?: string (1–60) }` | `200`: `{ "user": UserPublic }` | `400` invalid; `401`/`403` |
| `POST /api/v1/auth/change-password` | Cookie + `X-CSRF-Token` | `{ "current_password": string, "new_password": string (8–128) }` | `200`: `{ "status": "ok" }` (revokes other sessions, rotates current) | `401` wrong current password; `400` weak/same password |
| `POST /api/v1/auth/claim-workspace` | Cookie + `X-CSRF-Token` + `X-Workspace-Key` | `{ "confirm": true }` | `200`: `{ "claimed_count": int }` | `400` missing `confirm: true` or workspace key; `401`/`403` |

`UserPublic` **never** includes `password_hash`:
```json
{
  "id": "uuid",
  "name": "Alice Smith",
  "email": "alice@example.com",
  "email_verified": false,
  "created_at": "2026-12-13T10:00:00Z"
}
```

### 5.2 Reusing Existing Meeting Endpoints (No Duplication)

Existing `/api/v1/meetings/*` endpoints remain the **single source of truth** and gain optional session cookie resolution (`get_optional_current_user`):

- **`POST /api/v1/meetings` & `POST /api/v1/meetings/schedule`:**
  - If authenticated (valid cookie + `X-CSRF-Token`): sets `owner_user_id = user.id`, `owner_workspace_hash = None`, defaults `host_display_name = payload.host_display_name or user.name`.
  - If guest: existing behavior unchanged (requires `X-Workspace-Key`, sets `owner_workspace_hash`, returns `host_secret`).
- **`GET /api/v1/meetings`:**
  - If authenticated: returns meetings where `owner_user_id == user.id` (across all devices!).
  - If guest: existing behavior unchanged (requires `X-Workspace-Key`, returns meetings matching `owner_workspace_hash`).
- **`POST /api/v1/meetings/{code}/join`:**
  - If authenticated: sets `participants.user_id = user.id`, and grants `is_host = True` when `meeting.owner_user_id == user.id` (no `X-Host-Secret` needed for account owner!). Also still accepts `X-Workspace-Key` for device ban checks when present.
  - If guest: existing behavior unchanged (requires `X-Workspace-Key`, checks `X-Host-Secret`).
- **Host Controls (`mute-all`, `mute`, `remove`, `end`, `cancel`, `settings`, `history` delete):**
  - `authorize_host()` checks:
    1. Valid `Authorization: Bearer <participant_token>` with `participant.is_host == True`, **OR**
    2. Authenticated session cookie where `meeting.owner_user_id == current_user.id`, **OR**
    3. Valid `X-Host-Secret` matching `meeting.host_secret_hash`.
- **In-Room WebSocket & LiveKit:** Unchanged! Both modes receive identical `participant_token` and LiveKit `<participant_id>:<generation>` JWT.

---

## 6. Guest-to-Account Transition (`claim-workspace`)

A guest who previously created meetings in a browser may sign up or log in and want those meetings moved into their new account **without breaking active meetings or letting anyone hijack a meeting by guessing its ID**.

```mermaid
sequenceDiagram
    participant U as User Browser
    participant API as FastAPI Backend
    participant DB as SQLite (/data/app.db)

    Note over U: Browser holds X-Workspace-Key in localStorage\nand just signed in (HttpOnly session cookie)
    U->>U: Show prompt: "Move 3 guest meetings from this browser into your account?"
    U->>API: POST /api/v1/auth/claim-workspace\nCookie + X-CSRF-Token + X-Workspace-Key + {confirm: true}
    API->>API: Compute ws_hash = sha256(pepper + X-Workspace-Key)
    API->>DB: BEGIN IMMEDIATE transaction
    API->>DB: SELECT meetings WHERE owner_workspace_hash = ws_hash AND owner_user_id IS NULL
    loop Each owned guest meeting
        API->>DB: SET owner_user_id = user.id,\nowner_workspace_hash = NULL,\nhost_secret_hash = hash(new_unexposed_random_secret)
    end
    API->>DB: COMMIT
    API-->>U: 200 OK {claimed_count: 3}
    Note over U: Clear local host_secret_* keys for claimed codes\nExisting participants' participant_token & LiveKit sessions STAY CONNECTED
```

**Security Guarantees:**
- Requires **all three**: valid HttpOnly session cookie + valid `X-CSRF-Token` + valid `X-Workspace-Key` + explicit `{ "confirm": true }`.
- **Atomic transaction:** Only rows where `owner_workspace_hash == ws_hash AND owner_user_id IS NULL` are updated.
- Never transfers meetings owned by another account (`owner_user_id IS NOT NULL`).
- Never allows claiming by `meeting_code` or `invite_token` alone.
- **Zero disruption to active meetings:** Rotating `host_secret_hash` revokes future REST/lookup use of the old guest `host_secret`, while already-joined participants keep their valid `participant_token_hash` and LiveKit media session (and the newly authenticated owner keeps host authority via `owner_user_id == user.id`).
- Idempotent: repeating the call returns `{ "claimed_count": 0 }`.

---

## 7. Frontend Architecture & Routing

### 7.1 New Routes (Preserving Current Zoom Workplace Visual Language)
- **`/login`** — Clean centered Zoom Workplace-styled card: Email, Password, Sign In CTA, link to `/signup`, clear **"Join as Guest"** button back to `/` or `/join`.
- **`/signup`** — Name, Email, Password (min 8 chars), Create Account CTA, link to `/login`, **"Continue as Guest"** option.
- **`/settings` (or existing `AppSettingsModal` extended)** — When signed in, displays Profile tab (edit name), Security tab (change password, Sign Out), and **"Import guest meetings from this browser"** action when local guest meetings exist.

### 7.2 Auth Context & Header Changes
- Create `frontend/src/contexts/AuthContext.tsx` calling `GET /api/v1/auth/me` once on mount:
  - `200 OK` → `user` populated, `csrfToken` stored **in React memory only** (never in `localStorage`/`sessionStorage`).
  - `401 Unauthorized` → `user = null` (seamlessly operates in **Guest Mode**).
- Update `frontend/src/lib/api.ts`:
  - Pass `credentials: "include"` on all API requests.
  - Attach `X-CSRF-Token` header on state-changing requests (`POST`, `PATCH`, `PUT`, `DELETE`) when `csrfToken` is present.
- Update `AppShell.tsx` top bar (right side):
  - **Guest Mode:** Shows clean **`Sign in`** / **`Sign up`** buttons alongside the existing `GU` Display Name avatar popover (preserving quick guest use — never forcing login!).
  - **Account Mode:** Shows user's initials avatar badge; popover displays name, email, **`Settings / Profile`**, **`Claim guest meetings`** (if local guest host secrets exist), and **`Sign out`**.
- **No forced login walls:** `/`, `/join`, `/join/[identifier]`, `/room/[meetingCode]`, `/calendar`, `/meetings`, and `/schedule` all remain accessible in both Guest Mode and Account Mode.

---

## 8. Security Considerations & Threat Scenarios

| Threat | Mitigation |
| :--- | :--- |
| **Database leak (SQLite dump)** | Passwords hashed with Argon2id (64 MiB); session tokens & CSRF tokens stored only as peppered SHA-256 hashes. |
| **XSS token theft** | Session token lives solely in `HttpOnly; Secure` cookie — unreadable by JavaScript. Zero auth tokens in `localStorage`/`sessionStorage`. |
| **CSRF on state-changing routes** | `SameSite=Lax` (via Option A Vercel proxy) **plus** required `X-CSRF-Token` header bound to `user_sessions.csrf_token_hash` on all cookie-authenticated mutations. |
| **Credential stuffing / brute force** | In-memory per-IP + per-email sliding-window rate limiter on `/auth/login` and `/auth/signup` (e.g., 10 attempts / 5 min → `429 Retry-After`). |
| **User enumeration** | `POST /auth/login` returns identical `401` `"Invalid email or password."` for unknown email, wrong password, and disabled user (performing a dummy Argon2 verify on unknown email to equalize timing). `POST /auth/signup` returns generic `400` `"Unable to create account with this email."` or requires email verification later. |
| **Privilege escalation / IDOR** | Every account-owned resource query explicitly filters by `owner_user_id == current_user.id` server-side. Never trust client-supplied `user_id`, `is_host`, or `role`. |
| **Cross-browser host hijacking** | `claim-workspace` requires valid session cookie + CSRF + `X-Workspace-Key` + `confirm: true`; `host_secret_hash` rotated on transfer. |
| **Removed participant bypass** | Account users can additionally be blocked by `participants.user_id` (stronger than guest `device_key_hash`, closing the private-window bypass for logged-in users). |
| **Account-to-guest downgrade leak** | `POST /auth/logout` revokes DB session row, clears cookie, clears in-memory `csrfToken`, and does **not** expose account meetings to guest `X-Workspace-Key`. |

---

## 9. Safe Backward-Compatible Migration Strategy (Production Railway `/data/app.db`)

All changes are **strictly additive** — zero destructive operations, zero table rebuilds, zero data loss:

1. **Back up `/data/app.db`** before deploying the migration (Railway volume snapshot or SQLite `.backup`).
2. **Add `users` and `user_sessions` models** — created idempotently by `Base.metadata.create_all(bind=target_engine)`.
3. **Add `_ensure_auth_columns(target_engine)` in `backend/app/database.py`:**
   - Inspect `meetings` columns; if `owner_user_id` missing:
     ```sql
     ALTER TABLE meetings ADD COLUMN owner_user_id VARCHAR(36) REFERENCES users(id) ON DELETE SET NULL;
     CREATE INDEX IF NOT EXISTS ix_meetings_owner_user ON meetings (owner_user_id);
     ```
   - Inspect `participants` columns; if `user_id` missing:
     ```sql
     ALTER TABLE participants ADD COLUMN user_id VARCHAR(36) REFERENCES users(id) ON DELETE SET NULL;
     CREATE INDEX IF NOT EXISTS ix_participants_user_id ON participants (user_id);
     ```
4. **Preserve all legacy rows:** Existing meetings keep `owner_user_id = NULL` and their existing `owner_workspace_hash` / `host_secret_hash`. Existing invite links, guest sessions, chat messages, and rejoin tokens remain 100% valid.
5. **Rollback Safety:** Because no columns are dropped or renamed, rolling back to the previous Docker image still works cleanly against the upgraded database.

---

## 10. Phased Implementation Plan

| Phase | Scope | Key Files |
| :--- | :--- | :--- |
| **Phase 1: Backend Auth Core & Schema** | Add `argon2-cffi`, `User` & `UserSession` models, additive migrations (`owner_user_id`, `user_id`), `auth_service.py` (hash/verify, sessions, CSRF, rate limit), `/api/v1/auth/*` router, unit tests | `requirements.txt`, `models/user.py`, `models/user_session.py`, `database.py`, `services/auth_service.py`, `routers/auth.py` |
| **Phase 2: Hybrid Meeting Ownership** | Update `meetings.py`, `meeting_service.py`, `host_service.py` to support optional `current_user` alongside guest `X-Workspace-Key` / `X-Host-Secret`; implement atomic `POST /api/v1/auth/claim-workspace`; add regression tests | `routers/meetings.py`, `services/meeting_service.py`, `services/host_service.py` |
| **Phase 3: Same-Origin Proxy & CORS** | Add Vercel `/api/v1/*` rewrite in `frontend/next.config.ts` (Option A) OR enable `allow_credentials=True` (Option B); update `frontend/src/lib/api.ts` (`credentials: "include"`, `X-CSRF-Token`) | `frontend/next.config.ts`, `backend/app/main.py`, `frontend/src/lib/api.ts` |
| **Phase 4: Frontend Auth UI & Flows** | Create `AuthContext`, `/login`, `/signup`, header Sign in/Sign up vs Account avatar menu, Profile/Password settings, and Guest-to-Account claim prompt | `contexts/AuthContext.tsx`, `app/login/page.tsx`, `app/signup/page.tsx`, `components/layout/AppShell.tsx`, `components/dashboard/AppSettingsModal.tsx` |
| **Phase 5: Security QA & Production Rollout** | Full pytest + Vitest + multi-browser E2E (Guest + Account + Mixed meeting + Claim workspace + CSRF rejection + Logout revocation), backup `/data/app.db`, deploy Railway → Vercel | `tests/test_auth.py`, `tests/test_hybrid_ownership.py`, `frontend/src/__tests__/auth.test.tsx` |

---

## 11. Testing Strategy

- **Backend (`pytest`):**
  - Signup validation (email normalization, short password, duplicate email handling without enumeration).
  - Login success, wrong password, unknown email, disabled account (uniform `401`).
  - Login rate limiting (`429` after threshold).
  - Cookie attributes (`HttpOnly`, `Secure`, `SameSite`).
  - CSRF rejection (`403`) on missing/invalid `X-CSRF-Token`.
  - Logout revokes session (`GET /auth/me` → `401`).
  - Password change revokes other active sessions.
  - Mixed meeting: Account user creates meeting → Guest joins via link → both chat & use controls → Guest cannot act as host; Account owner resumes as host from a *second* browser without `host_secret`.
  - `claim-workspace`: requires session + CSRF + `X-Workspace-Key` + `confirm: true`; rejects stealing another account's meeting; rotates `host_secret_hash`; preserves active participants; idempotent on retry.
  - Additive migration test against a realistic copy of the existing 3-table production SQLite schema containing legacy `meetings` (guest & pre-workspace rows), `participants` (with `session_generation`, `rejoin_token_hash`), and `chat_messages` (public & private DMs), verifying all legacy rows, FKs, and indexes remain intact after `init_db()`.
  - Vercel rewrite proxy verification: confirm `Set-Cookie` forwarding, host-only cookie attributes (`Domain` unset), `Origin` validation (`403` on mismatch), and trusted-proxy rate limiting (`429`).
- **Frontend (`Vitest` + Playwright):**
  - `/login`, `/signup`, guest fallback when `/auth/me` returns `401`.
  - No passwords or session tokens ever written to `localStorage`/`sessionStorage`.
  - Header switches cleanly between Guest Mode and Account Mode across mobile (`375px`) and desktop (`1440px`).

---

## 12. Deployment Considerations

1. **No new database or external auth service required** — reuses existing Railway SQLite volume (`/data/app.db`).
2. **One new optional env var (recommended):** `SESSION_COOKIE_DOMAIN` (leave unset for Option A same-origin Vercel proxy). Reuse existing `HOST_AUTH_PEPPER` (or add a dedicated `AUTH_SESSION_PEPPER` for separation of duties).
3. **RAM footprint:** Single Uvicorn worker + Argon2id (64 MiB per concurrent hash) stays comfortably within Railway's container limits; keep `parallelism=1` and consider rate-limiting concurrent signups/logins.
4. **LiveKit & WebSockets:** Remain completely unchanged — direct `wss://` connection to Railway using first-frame `participant_token`.
5. **Backups:** Take a backup of `/data/app.db` before deploying Phase 1/2 to Railway.
