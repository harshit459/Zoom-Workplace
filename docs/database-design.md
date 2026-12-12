# Database Design (`docs/database-design.md`)

## 1. Entity Evaluation: `Meeting`, `Participant`, and `MeetingSession`

Before defining the schema, we critically evaluate whether the system needs two entities (`Meeting` + `Participant`) or three (`Meeting` + `Participant` + `MeetingSession`).

### What Each Entity Would Represent
- **`Meeting`:** The core meeting record (title, description, unique meeting code, invitation token, schedule time, duration, lifecycle status, and host secret hash).
- **`Participant`:** A person who joins a meeting (display name, host flag, connection/reconnection state, mute/camera state, and removal status).
- **`MeetingSession`:** A distinct *live execution instance* of a meeting (start time, end time, SFU room SID).

### Critical Trade-off Analysis
1. **When `MeetingSession` is necessary:**
   - Enterprise video platforms support **recurring meetings** (e.g., a daily standup using the same Meeting ID 100 times) and **Personal Meeting Rooms (PMI)** that open and close repeatedly. In those systems, `Meeting` is the template and `MeetingSession` records each individual occurrence.
2. **Why `MeetingSession` is unnecessary overhead here:**
   - Our requirements cover **instant meetings** and **single-occurrence scheduled meetings**. Once a meeting ends (`ended`), is cancelled (`cancelled`), or expires (`expired`), it cannot be reused; a new meeting gets a new `meeting_code`.
   - Introducing `MeetingSession` would force every join, WebSocket connect, and host control query to join `meetings -> meeting_sessions -> participants`, and would create dual-source-of-truth bugs between `Meeting.status` and `MeetingSession.status`.
   - Storing `started_at` and `ended_at` directly on `Meeting`, and `joined_at`, `left_at`, and `last_seen_at` on `Participant`, cleanly models both the meeting lifecycle and participant reconnections.

### Decision
**Adopt a 2-table schema (`meetings` and `participants`) and intentionally omit `meeting_sessions`.**  
*Future-proofing:* If recurring meetings are added later, `meeting_sessions` can be introduced by migrating `started_at`/`ended_at` off `meetings` and adding a nullable `session_id` FK on `participants`.

---

## 2. Entity-Relationship Diagram

```text
+-----------------------------------+       1       * +-----------------------------------+
|             meetings              |-----------------|           participants            |
+-----------------------------------+                 +-----------------------------------+
| id (PK, UUID/Text)                |                 | id (PK, UUID/Text)                |
| meeting_code (UNIQUE, 10 digits)  |                 | meeting_id (FK -> meetings.id)    |
| invite_token (UNIQUE, URL-safe)   |                 | display_name (Text, 1..60)        |
| title (Text, 1..120)              |                 | client_session_id (Text)          |
| description (Text, nullable)      |                 | participant_token_hash (Text)     |
| meeting_type ('instant'|'sched')  |                 | is_host (Boolean)                 |
| status ('scheduled'|'active'|     |                 | status ('joined'|'left'|'removed')|
|   'ended'|'expired'|'cancelled')  |                 | is_muted (Boolean)                |
| host_display_name (Text)          |                 | is_video_on (Boolean)             |
| host_secret_hash (Text, SHA-256)  |                 | joined_at (DateTime UTC)          |
| scheduled_start_at (DateTime UTC) |                 | left_at (DateTime UTC, nullable)  |
| duration_minutes (Integer)        |                 | last_seen_at (DateTime UTC)       |
| started_at (DateTime UTC, null)   |                 +-----------------------------------+
| ended_at (DateTime UTC, null)     |
| last_activity_at (DateTime UTC)   |
| created_at (DateTime UTC)         |
| updated_at (DateTime UTC)         |
+-----------------------------------+
```

---

## 3. Table Definitions, Constraints & Indexes

### 3.1 `meetings`

| Column | Type (SQLite / SQLAlchemy) | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `TEXT` (`String(36)`) | `PRIMARY KEY` | UUIDv4 string. |
| `meeting_code` | `TEXT` (`String(12)`) | `NOT NULL`, `UNIQUE` | 10-digit numeric string (e.g., `8429103341`), formatted as `842 910 3341` in UI. |
| `invite_token` | `TEXT` (`String(32)`) | `NOT NULL`, `UNIQUE` | Cryptographically random `secrets.token_urlsafe(16)`. |
| `title` | `TEXT` (`String(120)`) | `NOT NULL` | Defaults to `"<Host>'s Zoom Meeting"` (or `"Instant Meeting"`) if instant. |
| `description` | `TEXT` (`Text`) | `NULLABLE` | Optional agenda/notes for scheduled meetings (max 1000 chars). |
| `meeting_type` | `TEXT` (`String(16)`) | `NOT NULL`, `CHECK (meeting_type IN ('instant', 'scheduled'))` | Distinguishes instant vs. scheduled meetings. |
| `status` | `TEXT` (`String(16)`) | `NOT NULL`, `CHECK (status IN ('scheduled', 'active', 'ended', 'expired', 'cancelled'))` | Authoritative lifecycle state. |
| `host_display_name` | `TEXT` (`String(60)`) | `NOT NULL` | Display name of creator/host. |
| `host_secret_hash` | `TEXT` (`String(64)`) | `NOT NULL` | SHA-256 hex digest of `host_secret`. Never returned in API responses. |
| `owner_workspace_hash` | `TEXT` (`String(64)`) | `NULLABLE` | SHA-256 hex digest of browser `X-Workspace-Key` for workspace-scoped dashboard listing; never returned in API responses. |
| `scheduled_start_at` | `DATETIME` | `NULLABLE` | Required when `meeting_type = 'scheduled'`; stored in UTC. |
| `duration_minutes` | `INTEGER` | `NOT NULL`, `DEFAULT 30`, `CHECK (duration_minutes BETWEEN 15 AND 480)` | Scheduled duration (e.g., 15, 30, 45, 60, 90, 120). |
| `started_at` | `DATETIME` | `NULLABLE` | Timestamp when meeting first became `active`. |
| `ended_at` | `DATETIME` | `NULLABLE` | Timestamp when host ended the meeting. |
| `last_activity_at` | `DATETIME` | `NOT NULL` | Initialized to `created_at`; updated on join/leave/WS activity (throttled ~60s). Used for deterministic 24h idle expiration when 0 participants are joined. |
| `created_at` | `DATETIME` | `NOT NULL` | UTC creation timestamp. |
| `updated_at` | `DATETIME` | `NOT NULL` | UTC last-updated timestamp. |

**Indexes on `meetings`:**
- `uq_meetings_meeting_code` (UNIQUE on `meeting_code`) — fast lookup when joining by ID.
- `uq_meetings_invite_token` (UNIQUE on `invite_token`) — fast lookup when joining by invitation link.
- `ix_meetings_status_scheduled_start` (`status`, `scheduled_start_at`) — fast dashboard queries for upcoming and recent meetings.

### 3.2 `participants`

| Column | Type (SQLite / SQLAlchemy) | Constraints | Notes |
| :--- | :--- | :--- | :--- |
| `id` | `TEXT` (`String(36)`) | `PRIMARY KEY` | UUIDv4 string; also used as LiveKit `identity`. |
| `meeting_id` | `TEXT` (`String(36)`) | `NOT NULL`, `FOREIGN KEY REFERENCES meetings(id) ON DELETE CASCADE` | Owning meeting. |
| `display_name` | `TEXT` (`String(60)`) | `NOT NULL` | User-provided name before joining. |
| `client_session_id` | `TEXT` (`String(64)`) | `NOT NULL` | Browser-generated UUID to support seamless reconnection without duplicate tiles. |
| `participant_token_hash` | `TEXT` (`String(64)`) | `NULLABLE` | SHA-256 hex digest of the per-participant session token; cleared (`NULL`) on host removal so existing tokens cannot be reused. |
| `is_host` | `BOOLEAN` | `NOT NULL`, `DEFAULT 0` | Assigned **only** by backend after verifying `host_secret`. |
| `status` | `TEXT` (`String(16)`) | `NOT NULL`, `CHECK (status IN ('joined', 'left', 'removed'))` | `removed` invalidates token and blocks rejoin by the same `client_session_id` (limitation: without user accounts, a cleared/incognito browser gets a new `client_session_id`). |
| `is_muted` | `BOOLEAN` | `NOT NULL`, `DEFAULT 0` | Synced audio mute state. |
| `is_video_on` | `BOOLEAN` | `NOT NULL`, `DEFAULT 1` | Synced camera state. |
| `joined_at` | `DATETIME` | `NOT NULL` | UTC timestamp of join. |
| `left_at` | `DATETIME` | `NULLABLE` | Set on disconnect/leave/removal. |
| `last_seen_at` | `DATETIME` | `NOT NULL` | Updated on WebSocket heartbeat/activity. |

**Constraints & Indexes on `participants`:**
- `uq_participants_meeting_client` (`UNIQUE(meeting_id, client_session_id)`) — ensures a reconnecting browser tab resumes its existing participant identity rather than creating ghost duplicates.
- `ix_participants_meeting_status` (`meeting_id`, `status`) — fast active participant list queries.

---

## 4. SQLite Persistence & Concurrency on Railway

1. **Persistent Volume:** Mount a Railway Volume at `/data` and configure `DATABASE_URL=sqlite:////data/app.db` in Railway environment variables. Without a mounted volume, Railway's ephemeral container filesystem wipes SQLite on every redeploy.
2. **SQLite PRAGMAs (executed on every connection via SQLAlchemy `connect` event):**
   - `PRAGMA journal_mode=WAL;` — allows concurrent reads while a write is in progress.
   - `PRAGMA synchronous=NORMAL;` — safe durability with strong write throughput in WAL mode.
   - `PRAGMA foreign_keys=ON;` — enforces `ON DELETE CASCADE` and referential integrity.
   - `PRAGMA busy_timeout=5000;` — prevents transient `database is locked` errors under concurrent joins.
3. **Single Worker Process:** Run Uvicorn with `--workers 1` on Railway so both SQLite writes and the in-memory WebSocket `RoomManager` share a single coherent process state.
