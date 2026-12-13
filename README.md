<div align="center">

# Zoom Workplace Clone

**Real-time video conferencing built for zero-friction guest access, optional cross-device accounts, and production-grade security.**

[Live App](https://zoom-workplace-iota.vercel.app) · [Backend Health](https://zoom-workplace-production.up.railway.app/health) · [Repository](https://github.com/harshit459/Zoom-Workplace)

[![Frontend](https://img.shields.io/badge/Frontend-Next.js%2015%20%7C%20Vercel-0B5CFF?style=flat-square)](https://zoom-workplace-iota.vercel.app)
[![Backend](https://img.shields.io/badge/Backend-FastAPI%20%7C%20Railway-009688?style=flat-square)](https://zoom-workplace-production.up.railway.app/health)
[![Media](https://img.shields.io/badge/Media-LiveKit%20Cloud%20SFU-111827?style=flat-square)](https://livekit.io)
[![Database](https://img.shields.io/badge/Database-SQLite%20WAL%20%285%20Tables%29-003B57?style=flat-square)](#database-schema-erd)
[![Tests](https://img.shields.io/badge/Tests-136%20pytest%20%7C%2057%20vitest-16A34A?style=flat-square)](#testing--verification)

</div>

---

## Navigation Index

> Jump straight to the part you care about — whether you're exploring the **product experience** or auditing the **systems engineering**.

**Product:** [Vision & Why](#vision--why) | [Live Tour & Gallery](#live-tour--gallery) | [Core Workflows](#core-workflows) | [Guest vs. Account Mode](#guest-vs-account-mode) | [In-Meeting Experience](#in-meeting-experience) | [Responsive & Mobile](#responsive--mobile) | [Known Limitations & Roadmap](#known-limitations--roadmap)

**Engineering:** [Architecture Overview](#architecture-overview) | [Database Schema (ERD)](#database-schema-erd) | [Meeting Lifecycle](#meeting-lifecycle) | [Auth & Security Model](#auth--security-model) | [Join, WS & LiveKit Flows](#join-ws--livekit-flows) | [Claim Workspace Flow](#claim-workspace-flow) | [API Reference](#api-reference) | [WebSocket Protocol](#websocket-protocol) | [Repository Layout](#repository-layout) | [Local Setup & Env](#local-setup--env) | [Testing & Verification](#testing--verification) | [Production Deployment](#production-deployment)

---

# Part I — Product

## Vision & Why

### What
A full-stack, web-first video conferencing application inspired by **Zoom Workplace Web**. It delivers instant meetings, calendar scheduling, shareable invitation links, pre-join device checks, live multi-participant audio/video, screen sharing, public and private chat, reactions, raise hand, draggable Picture-in-Picture (PiP), and server-enforced host controls.

### Why
Most conference clones force one of two bad compromises:
1. **Fake UI demos** — hardcoded video tiles, mocked chat, and client-side-only host toggles that break with two real users.
2. **Account walls** — forcing signup just to jump into a 5-minute call.

This project solves both: **Guest Mode works immediately with zero signup**, while **optional accounts** let users sync their meeting history and host authority across devices — all backed by real SFU media, real WebSockets, real SQLite persistence, and real server-side authorization.

### How
- **Behavioral parity with Zoom Workplace Web:** Consistent light dashboard shell (`#F4F5F7` rail, elevated white rounded canvas, `#0B5CFF` primary CTAs) and dark meeting room (`#131619` canvas, `#1C1F24` toolbar, `#23B559` active speaker & Share, `#E02828` End/Leave).
- **Real infrastructure end-to-end:** Next.js 15 on Vercel, FastAPI + SQLite (WAL) on Railway with persistent `/data/app.db`, and LiveKit Cloud SFU for WebRTC audio/video/screen share.

---

## Live Tour & Gallery

> Replace the placeholder blocks below with captured screenshots saved under `docs/screenshots/`.

<table>
  <tr>
    <td width="50%">
      <strong>1. Signed-Out Welcome (<code>/welcome</code>)</strong><br />
      <sub>Choose Sign In, Sign Up, Continue as Guest, or Join Meeting.</sub>
      <br /><br />
      <!-- Placeholder: ![Welcome Screen](docs/screenshots/welcome.png) -->
      <code>[ Screenshot Placeholder: docs/screenshots/welcome.png ]</code>
    </td>
    <td width="50%">
      <strong>2. Home Dashboard (<code>/</code>)</strong><br />
      <sub>3-tile action grid (New meeting, Join, Schedule), live clock, and upcoming feed.</sub>
      <br /><br />
      <!-- Placeholder: ![Home Dashboard](docs/screenshots/home-dashboard.png) -->
      <code>[ Screenshot Placeholder: docs/screenshots/home-dashboard.png ]</code>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <strong>3. Calendar & Scheduling (<code>/calendar</code>, <code>/schedule</code>)</strong><br />
      <sub>Day / Work week / Week views with UTC-safe scheduling modal.</sub>
      <br /><br />
      <!-- Placeholder: ![Calendar View](docs/screenshots/calendar.png) -->
      <code>[ Screenshot Placeholder: docs/screenshots/calendar.png ]</code>
    </td>
    <td width="50%">
      <strong>4. Pre-Join Device Check (<code>/join/[identifier]</code>)</strong><br />
      <sub>Live camera preview, mic/video toggles, display name, explicit host/guest mode.</sub>
      <br /><br />
      <!-- Placeholder: ![Pre-Join](docs/screenshots/pre-join.png) -->
      <code>[ Screenshot Placeholder: docs/screenshots/pre-join.png ]</code>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <strong>5. Meeting Room — Gallery & Speaker View (<code>/room/[meetingCode]</code>)</strong><br />
      <sub>11 + 1 overflow gallery, pinned video, active speaker border, floating reactions.</sub>
      <br /><br />
      <!-- Placeholder: ![Meeting Room](docs/screenshots/meeting-room.png) -->
      <code>[ Screenshot Placeholder: docs/screenshots/meeting-room.png ]</code>
    </td>
    <td width="50%">
      <strong>6. Mobile Meeting Room & More Sheet</strong><br />
      <sub>Compact toolbar (Mute, Video, Participants, React, More, End) with Chat & Share inside More.</sub>
      <br /><br />
      <!-- Placeholder: ![Mobile Meeting](docs/screenshots/mobile-meeting.png) -->
      <code>[ Screenshot Placeholder: docs/screenshots/mobile-meeting.png ]</code>
    </td>
  </tr>
</table>

---

## Core Workflows

| Flow | What the user does | Why it matters | How it works |
| :--- | :--- | :--- | :--- |
| **Instant Meeting** | Clicks **New meeting** on `/` | Zero-wait collaboration | Creates an `active` meeting via `POST /api/v1/meetings`, saves `host_secret`, runs duplicate-tab guard, requests combined mic/camera permissions, and enters `/room/[meetingCode]`. |
| **Schedule Meeting** | Picks date, time, duration & options on `/calendar` or `/schedule` | Async planning across timezones | Converts local time to UTC, persists policy flags (waiting room, chat, screen share, unmute, video, rename), returns a shareable invite link. |
| **Join via Link / ID** | Opens `/join/[token]` or types 10-digit ID on `/join` | Frictionless guest entry | Looks up status (`scheduled` / `active` / terminal), warns on not-started or ended meetings, never auto-grants host privileges from a shared link. |
| **Manage History** | Browses `/meetings` or `/calendar` | Clear separation of active vs. past calls | Terminal meetings (`ended`, `expired`, `cancelled`) hide copy-invite/start/join controls and allow host/owner deletion from history. |
| **Persistent PiP** | Clicks a sidebar link while in a live meeting | Multitask without dropping the call | Minimizes the live meeting into a **draggable Picture-in-Picture window** (`PersistentMeetingHost`). Clicking **End Meeting** closes it cleanly with no flash. |

---

## Guest vs. Account Mode

### What
Users can freely choose between **Guest Mode** (zero signup) and **Account Mode** (email + password backed by SQLite — no external auth provider).

### Why
- Guests should never be blocked by a login wall to attend or host a quick call.
- Returning hosts want their meetings, history, and host authority available on **any device** — not locked to one browser's `localStorage`.

### How
| Capability | Guest Mode | Account Mode |
| :--- | :--- | :--- |
| Create instant & scheduled meetings | Scoped to browser `X-Workspace-Key` | Scoped to `owner_user_id` (syncs across devices) |
| Join meetings via link or 10-digit ID | Supported | Supported (guests & signed-in users share the same room) |
| Resume as host on a *second* browser | Requires original `host_secret` | Automatic via verified `HttpOnly` session cookie |
| Removal enforcement | Blocked by session ID + browser profile key | Additionally blocked by `user_id` across devices/tabs |
| Migrate prior guest meetings | N/A | Explicit, checkbox-confirmed **Import guest meetings** (`claim-workspace`) |
| Sign out behavior | Editable display name stays local | Revokes server session, clears CSRF, navigates to `/welcome`, refreshes meeting views |

---

## In-Meeting Experience

- **Views:** Responsive **Gallery View** (max `11 + 1` overflow tile per page), **Speaker View** with scrollable hidden-scrollbar filmstrip, and **Pin / Unpin** video (pin badge & unpin button inside the tile).
- **Audio & Video:** LiveKit Cloud WebRTC audio/video, device selection (mic, speaker, camera), speaker test tone, autoplay recovery (**Enable Audio** prompt only hides when all active remote audio elements succeed), and local video background effects (**None** and **Blur**).
- **Chat:** Real-time **Meeting Group Chat** and **Private Direct Messages** (strictly isolated — even the host cannot read guest-to-guest DMs), recipient dropdown (`To: Meeting Group Chat`), info popover, chat preview toggle, and host chat permission menu (`No one`, `Host and co-hosts`, `Everyone`, `Everyone and anyone directly`).
- **Reactions & Raise Hand:** Synchronized floating emojis rising along the left vertical strip of the stage (`20–30%` width), plus **Raise Hand** / **Lower Hand** / **Lower All Hands** with raised participants promoted forward.
- **Host Tools (inside `More`):** Lock meeting, waiting room + Admit, Mute individual / Mute All, Remove participant, Lower hand(s), allow/disallow unmute, video, screen share, reactions, rename, and chat permissions — all enforced server-side.
- **Auto-End Safety:** Active meetings automatically end after the configured default max duration (`30` minutes by default) via background sweep and lifecycle evaluation.

---

## Responsive & Mobile

- Tested across phone (`320×720`, `375×812`, `430×932`), tablet (`768×1024`), laptop (`1024×768`, `1366×768`), and desktop (`1440×900`, `1920×1080`).
- **Mobile Meeting Toolbar:** Shifts **Chat** and **Share** into the **More** menu (`Mute | Video | Participants | React | More | End`) so the red **End/Leave** button is always fully visible with `shrink-0`.
- **Mobile Reactions:** Shifted left (`left-[8px]`–`left-[56px]`, `overflow-visible` on mobile) so emojis and sender pills never clip against screen borders.
- **Mobile Video Tiles:** Full-box `object-cover` framing (no vertical pillarboxing inside landscape tiles).
- **Mobile Panels & Modals:** Full-screen sheets for Participants & Chat, `dvh`-safe modal heights, and mobile Settings access via the avatar menu.

---

## Known Limitations & Roadmap

- **Deferred by design:** Email verification and password reset are deferred until an email provider is selected.
- **Account deletion:** v1 uses **account deactivation** (`is_active = False`) rather than hard `DELETE` so meetings and chat history are never orphaned.
- **Browser-scoped guest history:** Clearing browser storage loses access to unclaimed guest `X-Workspace-Key` meeting history.
- **Future advanced features (documented, not faked):** Cloud Recording (requires LiveKit Egress), Live Captions & Transcripts (requires LiveKit STT Agent), and AI Meeting Summaries (requires transcription + LLM pipeline).
- **Header visual placeholders:** `Admin Center`, `Download`, and `Upgrade` in the top bar are visual-only to preserve layout fidelity with Zoom Workplace Web.

---

# Part II — Engineering

## Architecture Overview

### What
A **modular monolith** backend (FastAPI + SQLAlchemy 2.x + SQLite WAL) paired with a **Next.js 15 App Router** frontend, communicating over:
- **Same-origin proxied REST (`/api/v1/*`)** via Next.js rewrites (`next.config.ts`) so host-only `HttpOnly` session cookies work cleanly on Vercel without cross-origin cookie hacks.
- **Direct WebSockets (`wss://.../ws/meetings/{meeting_code}`)** authenticated via first-frame `participant_token` (never in the URL query string).
- **LiveKit Cloud SFU** for WebRTC media transport, server-side permission sync, and HMAC-verified webhooks.

### Why
Splitting into microservices or introducing external auth/DB SaaS would add latency, operational cost, and failure modes with zero benefit at this scale. A single FastAPI worker + SQLite WAL volume on Railway provides strong atomicity (especially for CAS credential rotation and `claim-workspace`), simple ops, and predictable latency.

### How
```mermaid
flowchart LR
    subgraph Browser["Browser Client (Desktop / Mobile)"]
        UI["Next.js 15 React 19 UI"]
        LKClient["livekit-client WebRTC"]
        WSClient["useMeetingSocket (WS)"]
    end

    subgraph Vercel["Vercel Edge / Next.js Server"]
        Proxy["Rewrite Proxy\n/api/v1/:path* -> Backend"]
    end

    subgraph Railway["Railway Backend (1 Replica, 1 Uvicorn Worker)"]
        API["FastAPI Modular Monolith\n(auth, meetings, ws, livekit_webhook)"]
        RM["In-Memory RoomManager\n(authoritative WS fan-out)"]
        Reconciler["Background Tasks\n(media reconciler + auto-end sweep)"]
        DB[("SQLite WAL\n/data/app.db")]
    end

    subgraph LiveKit["LiveKit Cloud (SFU)"]
        SFU["Media Rooms & Tracks"]
        WH["Signed Webhooks"]
    end

    UI -->|"Same-origin REST\ncredentials: include\nX-CSRF-Token"| Proxy
    Proxy -->|"Proxied HTTP + Cookie"| API
    WSClient -->|"Direct wss://\nFirst-frame auth"| API
    API --> RM
    API --> DB
    Reconciler --> DB
    Reconciler --> SFU
    LKClient <-->|"WebRTC Audio/Video/Share\nShort-lived JWT"| SFU
    WH -->|"HMAC-verified POST\n/api/v1/livekit/webhook"| API
```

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

Lifecycle transitions are deterministically enforced server-side on every read, lookup, join, host action, and background sweep.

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

### Key Guarantees
- **Zero external auth vendors:** Native Argon2id (`time_cost=2, memory_cost=65536, parallelism=1`) password hashing with dummy-hash timing equalization on unknown emails.
- **Anti-enumeration:** Login returns generic `401 "Invalid email or password."` for unknown email, wrong password, or deactivated account; duplicate signup returns `409 Conflict`.
- **Host-only session cookies:** `zw_session` is `HttpOnly; Secure; SameSite=Lax; Path=/` with `Domain` omitted, served through Vercel's `/api/v1/:path*` same-origin rewrite proxy.
- **CSRF & Origin protection:** Session-bound `csrf_token` is returned in JSON and kept **strictly in memory** (never `localStorage`/`sessionStorage`). Mutating endpoints validate `Origin` + `X-CSRF-Token`.
- **Proxy-safe rate limiting:** Sliding-window limiter extracts client IP from the rightmost hop of `X-Forwarded-For` behind Railway's proxy.
- **Zero-trust host authority:** `is_host` from the frontend is never trusted. Privileged actions require one of:
  1. Verified account owner session cookie (`meeting.owner_user_id == user.id`),
  2. Valid `X-Host-Secret` matching `meeting.host_secret_hash`, or
  3. Valid `Authorization: Bearer <participant_token>` for a `joined` participant with `is_host = True` in SQLite.
- **No secrets in frontend:** `LIVEKIT_API_SECRET`, `HOST_AUTH_PEPPER`, and `SESSION_TOKEN_SECRET` live strictly on Railway.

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

- **Tab-collision protection:** `BroadcastChannel` handshake assigns every simultaneously open tab a unique `client_session_id` (generated with `crypto.randomUUID()` / `crypto.getRandomValues()` only).
- **Atomic CAS credential rotation:** Reclaiming an existing participant increments `session_generation` using a conditional SQLite `UPDATE` and supports idempotent retries within the replay window (`join_attempt_id` + proof).
- **WebSocket first-frame auth:** Tokens are **never** passed in the query string; the client sends `{ type: "auth", participant_token }` immediately after connecting.
- **Generation-scoped LiveKit identities:** Media identities include the participant's `session_generation`, allowing the background reconciler to remove stale tracks cleanly and enforce host media policies (`allow_unmute`, `allow_video`, `allow_screen_share`).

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

Allows a newly signed-in user to explicitly migrate meetings previously created as a guest in the current browser into their account — without risking theft or stale host links.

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
    I --> J["Return { claimed_count: N }\nFrontend triggers notifyMeetingsChanged()"]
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
├── AGENTS.md                        # Persistent coding standards & UI tokens
├── README.md                        # This document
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
│   │   └── realtime/                # RoomManager (authoritative WS state)
│   └── tests/                       # 136 pytest unit & integration tests
└── frontend/
    ├── next.config.ts               # Same-origin /api/v1/:path* rewrite proxy
    ├── vitest.config.ts
    ├── .env.example
    └── src/
        ├── app/                     # /, /welcome, /login, /signup, /calendar,
        │                            # /meetings, /schedule, /join, /join/[identifier],
        │                            # /room/[meetingCode]
        ├── contexts/                # AuthContext (session hydration, authVersion)
        ├── components/
        │   ├── auth/                # ClaimWorkspaceCard
        │   ├── dashboard/           # ActionGrid, LiveClockCard, MeetingList, MeetingDetail,
        │   │                        # ScheduleModal, JoinModal, AppSettingsModal, InstantJoinFlow
        │   ├── layout/              # AppShell (header, left rail, mobile bottom nav)
        │   ├── meeting-room/        # MeetingRoom, PersistentMeetingHost (draggable PiP),
        │   │                        # VideoGrid, SpeakerView, ParticipantTile, ControlToolbar,
        │   │                        # ParticipantsPanel, ChatPanel, HostControls, ReactionsOverlay,
        │   │                        # RemoteAudioRenderer, MeetingSettingsModal, VideoEffectsModal
        │   └── ui/                  # Badge, Button, Dialog, Input
        ├── hooks/                   # useMeetingSocket, useLiveKitRoom
        ├── lib/                     # api.ts (relative + credentials + in-memory CSRF),
        │                            # storage.ts, formatters.ts, tabSessionGuard.ts, videoEffects.ts
        ├── types/                   # auth.ts, meeting.ts
        └── __tests__/               # 57 Vitest tests across 9 test files
```

---

## Local Setup & Env

### Backend
```bash
cd backend
python -m venv .venv
# Windows: .venv\Scripts\activate
# macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

### Frontend
```bash
cd frontend
npm install
cp .env.example .env.local
npm run dev
```

Open `http://localhost:3000`.

### Environment Variables

**Backend (`backend/.env.example`)**
```env
APP_ENV=development
DATABASE_URL=sqlite:///./app.db
ALLOWED_ORIGINS=http://localhost:3000
APP_BASE_URL=http://localhost:3000
HOST_AUTH_PEPPER=
SESSION_TOKEN_SECRET=

# Optional for local dev; required for live audio/video/screen sharing
LIVEKIT_URL=
LIVEKIT_API_KEY=
LIVEKIT_API_SECRET=
LIVEKIT_TOKEN_TTL_MINUTES=15
LIVEKIT_RECONCILE_INTERVAL_SECONDS=30
JOIN_REPLAY_WINDOW_SECONDS=60
MEDIA_RECONNECT_GRACE_SECONDS=120
DEFAULT_MEETING_MAX_DURATION_MINUTES=30
MEETING_EXPIRY_SWEEP_INTERVAL_SECONDS=30
```

**Frontend (`frontend/.env.example`)**
```env
# Server-side rewrite target used by next.config.ts (/api/v1/:path*)
BACKEND_API_URL=http://127.0.0.1:8000
NEXT_PUBLIC_API_URL=http://127.0.0.1:8000

# Direct WebSocket origin (wss:// in production)
NEXT_PUBLIC_WS_URL=ws://127.0.0.1:8000
```

---

## Testing & Verification

```bash
# Backend (136 tests: auth, hybrid ownership, claim-workspace, legacy migration,
# security hardening, chat isolation, host controls, auto-end, webhooks)
backend/.venv/Scripts/python -m pytest backend/tests -q

# Frontend (57 tests across 9 files + TypeScript + ESLint + production build)
npm --prefix frontend test
npx --prefix frontend tsc --noEmit
npm --prefix frontend run lint
npm --prefix frontend run build
```

Latest verified results on `master`:
- **Backend `pytest`:** `136 passed, 1 warning`
- **Frontend `vitest`:** `9 test files passed, 57/57 tests passed`
- **TypeScript (`tsc --noEmit`):** `0 errors`
- **ESLint:** `0 errors`
- **Next.js production build:** succeeded cleanly

---

## Production Deployment

| Component | Platform | Key Configuration |
| :--- | :--- | :--- |
| **Frontend** | Vercel (`https://zoom-workplace-iota.vercel.app`) | Root directory `frontend`; `BACKEND_API_URL` (or `NEXT_PUBLIC_API_URL` fallback) set to Railway URL for `/api/v1/:path*` rewrite; `NEXT_PUBLIC_WS_URL=wss://zoom-workplace-production.up.railway.app`. |
| **Backend** | Railway (`https://zoom-workplace-production.up.railway.app`) | Root build context, `backend/Dockerfile`, single replica & single Uvicorn worker, `PORT=8080`, healthcheck `/health`. |
| **Database** | Railway Persistent Volume | Mounted at `/data` with `DATABASE_URL=sqlite:////data/app.db` (WAL + foreign keys enabled). Snapshot `/data/app.db` before major upgrades. |
| **Media SFU** | LiveKit Cloud | Webhook endpoint: `https://zoom-workplace-production.up.railway.app/api/v1/livekit/webhook`. |

---

<div align="center">
<sub>Built as an original Zoom Workplace-inspired engineering project — no trademarked logos or affiliation claimed.</sub>
</div>
