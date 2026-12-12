# API & WebSocket Contract (`docs/api-contract.md`)

**Base URL:** `/api/v1`  
**Content-Type:** `application/json`  
**Timestamps:** ISO-8601 UTC (`2026-12-12T08:00:00Z`)

---

## 1. Common Error Format

All `4xx` / `5xx` responses follow a consistent JSON structure:

```json
{
  "detail": {
    "code": "MEETING_NOT_FOUND",
    "message": "No meeting exists with the provided ID or invitation link."
  }
}
```

### Standard Error Codes
| HTTP Status | `code` | Meaning |
| :--- | :--- | :--- |
| `400` | `VALIDATION_ERROR` | Invalid input (e.g., past schedule time, blank display name). |
| `401` | `WORKSPACE_KEY_REQUIRED` | Missing or invalid `X-Workspace-Key` header on workspace-scoped meeting creation, scheduling, or listing. |
| `403` | `FORBIDDEN_HOST_ACTION` | Missing or invalid `host_secret` / `participant_token` for host-only action. |
| `403` | `PARTICIPANT_REMOVED` | Participant was removed by host and cannot rejoin this meeting. |
| `404` | `MEETING_NOT_FOUND` | Meeting code or invitation token does not exist. |
| `409` | `MEETING_NOT_STARTED` | Scheduled meeting has not been started by the host yet. |
| `410` | `MEETING_ENDED` | Meeting was explicitly ended by the host. |
| `410` | `MEETING_EXPIRED` | Meeting passed its expiration window. |
| `410` | `MEETING_CANCELLED` | Scheduled meeting was cancelled by the host. |

---

## 2. REST Endpoints

### 2.1 Health Check
- **`GET /health`**
- **Response (`200 OK`):**
  ```json
  { "status": "ok", "database": "connected", "livekit_configured": true }
  ```

### 2.2 Create Instant Meeting
- **`POST /api/v1/meetings`**
- **Headers:** `X-Workspace-Key: <browser_workspace_key>` (required, >= 16 chars; stored hashed as `owner_workspace_hash`)
- **Request:**
  ```json
  {
    "title": "Team Sync Meeting",
    "host_display_name": "Guest Host"
  }
  ```
  - `title`: optional (1–120 chars; defaults to `"<host_display_name>'s Meeting"`).
  - `host_display_name`: required (1–60 chars, trimmed).
- **Response (`201 Created`):**
  ```json
  {
    "meeting": {
      "id": "550e8400-e29b-41d4-a716-446655440000",
      "meeting_code": "8429103341",
      "invite_token": "x9K2mP7qR4tV8wZ1",
      "invite_url": "https://app.example.com/join/x9K2mP7qR4tV8wZ1",
      "title": "Team Sync Meeting",
      "description": null,
      "meeting_type": "instant",
      "status": "active",
      "host_display_name": "Guest Host",
      "scheduled_start_at": null,
      "duration_minutes": 60,
      "started_at": "2026-12-12T08:00:00Z",
      "ended_at": null,
      "last_activity_at": "2026-12-12T08:00:00Z",
      "created_at": "2026-12-12T08:00:00Z",
      "participant_count": 0
    },
    "host_secret": "s3cr3t_returned_only_once_at_creation"
  }
  ```

### 2.3 Schedule a Meeting
- **`POST /api/v1/meetings/schedule`**
- **Headers:** `X-Workspace-Key: <browser_workspace_key>` (required, >= 16 chars)
- **Request:**
  ```json
  {
    "title": "Product Design Review",
    "description": "Review Zoom UI fidelity and milestone 3",
    "host_display_name": "Guest Host",
    "scheduled_start_at": "2026-12-13T10:00:00Z",
    "duration_minutes": 45
  }
  ```
  - `scheduled_start_at`: must be in the future (with 2-minute clock-skew tolerance).
  - `duration_minutes`: integer `15..480`.
- **Response (`201 Created`):** Same shape as `2.2` (`status: "scheduled"`, `host_secret` returned once).

### 2.4 List Dashboard Meetings (Upcoming & Recent)
- **`GET /api/v1/meetings`**
- **Headers:** `X-Workspace-Key: <browser_workspace_key>` (required; filters results strictly to `owner_workspace_hash`)
- **Query Params:** `filter` (`all` | `upcoming` | `recent`, default `all`), `limit` (default `20`, max `50`).
- **Response (`200 OK`):**
  ```json
  {
    "upcoming": [ /* MeetingSummary[] sorted by scheduled_start_at ASC */ ],
    "recent": [ /* MeetingSummary[] sorted by updated_at DESC */ ]
  }
  ```
  *Note:* Side-effect-safe lifecycle evaluation marks any overdue scheduled/instant meetings as `expired` before returning.

### 2.5 Validate / Lookup Meeting (Before Join)
- **`GET /api/v1/meetings/lookup?identifier={meeting_code_or_invite_token}`**
  - Accepts either formatted/unformatted `meeting_code` (e.g., `842-910-3341` or `8429103341`) or `invite_token`.
- **Response (`200 OK`):**
  ```json
  {
    "id": "550e8400-e29b-41d4-a716-446655440000",
    "meeting_code": "8429103341",
    "invite_token": "x9K2mP7qR4tV8wZ1",
    "title": "Product Design Review",
    "description": "Review Zoom UI fidelity",
    "meeting_type": "scheduled",
    "status": "scheduled",
    "host_display_name": "Guest Host",
    "scheduled_start_at": "2026-12-13T10:00:00Z",
    "duration_minutes": 45,
    "participant_count": 1,
    "can_join": false,
    "join_blocked_reason": "MEETING_NOT_STARTED"
  }
  ```
  - Optional `X-Host-Secret` header: if valid for this scheduled meeting, `can_join` is `true` and `join_blocked_reason` is `null` (host can start early).
  - Returns `404` if not found; `410` (`MEETING_ENDED` / `MEETING_EXPIRED` / `MEETING_CANCELLED`) if ended, expired, or cancelled.

### 2.6 Join Meeting
- **`POST /api/v1/meetings/{meeting_code}/join`**
- **Headers (Optional):** `X-Host-Secret: <host_secret>`
- **Request:**
  ```json
  {
    "display_name": "Priya",
    "client_session_id": "f47ac10b-58cc-4372-a567-0e02b2c3d479",
    "initial_muted": false,
    "initial_video_on": true
  }
  ```
- **Server Logic:**
  1. Run deterministic lifecycle evaluation (expire overdue scheduled meetings or 24h-idle active meetings with 0 joined participants). Reject `ended`, `expired`, or `cancelled` meetings with `410`.
  2. Verify `X-Host-Secret` against `host_secret_hash` using `hmac.compare_digest`. Never trust any client `is_host` field.
  3. If `meeting.status == 'scheduled'`:
     - If caller is the verified host (`X-Host-Secret` valid): transition `status` → `active`, set `started_at = now()`, `last_activity_at = now()`.
     - Otherwise: reject with `409 Conflict` (`MEETING_NOT_STARTED`). Non-host participants cannot activate a scheduled meeting.
  4. Upsert `Participant` by `(meeting_id, client_session_id)`. Reject with `403 PARTICIPANT_REMOVED` if `status == 'removed'`.
  5. Mint `participant_token` (stored hashed), update `meeting.last_activity_at = now()`, and mint LiveKit JWT (if LiveKit is configured).
- **Response (`200 OK`):**
  ```json
  {
    "meeting": { /* MeetingSummary */ },
    "participant": {
      "id": "p-uuid-123",
      "display_name": "Priya",
      "is_host": false,
      "is_muted": false,
      "is_video_on": true
    },
    "participant_token": "pt_random_session_token",
    "livekit": {
      "enabled": true,
      "url": "wss://your-project.livekit.cloud",
      "token": "eyJhbGciOiJIUzI1NiIs..."
    },
    "participants": [ /* Active ParticipantPublic[] */ ]
  }
  ```

### 2.7 Host Controls (REST — Strictly Authorized)
All host endpoints require `Authorization: Bearer <participant_token>` (where participant has `is_host = True` in DB) **or** `X-Host-Secret: <host_secret>`.

- **`POST /api/v1/meetings/{meeting_code}/mute-all`**
  - Separates three distinct responsibilities:
    1. **Database mute state:** Updates all non-host `joined` participants to `is_muted = true`.
    2. **WebSocket mute notifications:** Broadcasts `host_muted_all` and `participant_updated` to connected clients so the UI and local client audio tracks mute immediately.
    3. **LiveKit media-track muting (when LiveKit Cloud is configured and audio tracks are published):** Best-effort server-side call to LiveKit `get_participant` + `mute_published_track` for active audio `track_sid`s using server-side LiveKit API credentials.
  - **Response (`200 OK`):** `{ "muted_count": 3 }`
- **`POST /api/v1/meetings/{meeting_code}/participants/{participant_id}/mute`**
  - Updates `is_muted = true` in DB, sends `force_mute` + broadcasts `participant_updated` over WebSocket, and performs best-effort LiveKit `mute_published_track` for published audio tracks when LiveKit Cloud is configured.
- **`POST /api/v1/meetings/{meeting_code}/participants/{participant_id}/remove`**
  - Marks participant `status = 'removed'`, `left_at = now()`, **clears `participant_token_hash = NULL`** (so their existing token cannot be reused), removes from LiveKit room, closes their WebSocket (`4003`), and broadcasts `participant_left`.
  - **Response (`200 OK`):** `{ "removed_participant_id": "p-uuid-456" }`
- **`POST /api/v1/meetings/{meeting_code}/end`**
  - Transitions meeting `status = 'ended'`, `ended_at = now()`, marks all participants `left`, closes LiveKit room, and broadcasts `meeting_ended` to all connected WebSockets.
  - **Response (`200 OK`):** `{ "status": "ended", "ended_at": "2026-12-12T08:45:00Z" }`
- **`DELETE /api/v1/meetings/{meeting_code}`** (Cancel scheduled meeting)
  - Requires `X-Host-Secret`; transitions a `scheduled` meeting to `status = 'cancelled'` (returns `409` if already `active`, `ended`, or `expired`).
  - **Response (`200 OK`):** `{ "status": "cancelled" }`

---

## 3. WebSocket Protocol (`/ws/meetings/{meeting_code}`)

**Connection URL:**  
`wss://<backend-host>/ws/meetings/{meeting_code}?token=<participant_token>`

- On connect, the server validates `participant_token` against `participants.participant_token_hash` and confirms `meeting.status == 'active'` and `participant.status == 'joined'`.
- Invalid or removed connections are rejected with WebSocket close codes (`4001` Unauthorized, `4003` Removed, `4010` Meeting Ended).

### 3.1 Client → Server Events

| `type` | Payload | Description |
| :--- | :--- | :--- |
| `ping` | `{}` | Heartbeat every 20s; updates `last_seen_at`. |
| `media_state_update` | `{ "is_muted": bool, "is_video_on": bool }` | Syncs mic/camera icon state to all participants. |
| `leave_meeting` | `{}` | Graceful leave (marks `status = 'left'`). |
| `host_mute_all` | `{}` | Host-only (verified against DB `is_host`). |
| `host_mute_participant` | `{ "participant_id": "..." }` | Host-only. |
| `host_remove_participant` | `{ "participant_id": "..." }` | Host-only. |
| `host_end_meeting` | `{}` | Host-only. |

### 3.2 Server → Client Events

| `type` | Payload | Description |
| :--- | :--- | :--- |
| `room_state` | `{ "meeting": {...}, "participants": [...] }` | Sent immediately on connect/reconnect. |
| `participant_joined` | `{ "participant": {...} }` | Broadcast when a new participant connects. |
| `participant_updated` | `{ "participant": {...} }` | Broadcast on mute/video state changes. |
| `participant_left` | `{ "participant_id": "...", "reason": "left" \| "disconnected" \| "removed" }` | Broadcast when a participant leaves or is removed. |
| `host_muted_all` | `{ "by_host_name": "..." }` | Instructs non-host clients to mute local mic & show Zoom toast. |
| `force_mute` | `{ "by_host_name": "..." }` | Sent to a specific participant muted by host. |
| `kicked` | `{ "reason": "You have been removed by the host." }` | Sent to removed participant before closing WS. |
| `meeting_ended` | `{ "ended_at": "..." }` | Broadcast to all clients before closing WS. |
| `pong` | `{}` | Heartbeat acknowledgment. |
