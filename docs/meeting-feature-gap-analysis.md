# VeloMeet Behaviour-First Product Gap Analysis (`docs/meeting-feature-gap-analysis.md`)

This document evaluates the current VeloMeet implementation against **Zoom Workplace** interaction behavior and defines the exact frontend, backend, database, and security architecture required to implement real, server-enforced meeting functionality.

---

## 1. Feature-by-Feature Gap Analysis

| Feature | Existing Functionality | Missing Functionality | Expected Zoom Behaviour | Frontend Components | Backend APIs / WS Events |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Public & Private Chat** | `ChatPanel.tsx` uses LiveKit `DataChannel` only; no persistence, no DMs, no WS relay. | Server-persisted public (`Everyone`) & private (`Direct`) chat threads; per-thread history; separate unread counts; reconnect restore; host-excluded guest-to-guest DM privacy. | Clicking `Chat` opens panel with `Everyone` + `New chat` recipient picker. Selecting a person opens a private thread (`Harsh -> Alice`). Only sender & recipient receive DMs; history survives reconnects/reloads. | `ChatPanel.tsx`, `ControlToolbar.tsx`, `MeetingRoom.tsx`, `useMeetingSocket.ts` | WS: `chat_message`, `chat_history` (or `GET /api/v1/meetings/{code}/chat`). |
| **Chat Permissions** | Static `API pending` UI in `HostControls.tsx`. | Host-configurable `no_one`, `host_only`, `everyone`, `everyone_and_direct` enforced by FastAPI. | Host changes chat permission in `Host tools` or `Chat` `...`; backend rejects disallowed messages with error and updates UI immediately. | `HostControls.tsx`, `ChatPanel.tsx`, `MeetingRoom.tsx` | `PATCH /api/v1/meetings/{code}/settings`, WS `meeting_settings_updated`. |
| **Reactions & Raise Hand** | Local/DataChannel-only floating emojis & `raisedHandIds` state; no DB/WS persistence or host enforcement. | Server-relayed `reaction` & `raise_hand` over WS; persistent `hand_raised` on `Participant`; host `Lower Hand` / `Lower All Hands`; `allow_reactions` enforcement. | Clicking `React` sends `👍 ❤️ 😂 🎉 👏` (auto-dismiss) or toggles `Raise Hand` (persists in Participants until lowered by user or host). | `ControlToolbar.tsx`, `ReactionsOverlay.tsx`, `ParticipantsPanel.tsx`, `MeetingRoom.tsx` | WS: `reaction`, `raise_hand`, `hand_state_updated`, `host_lower_hand`. |
| **Participants Panel** | Search, `(You)`/`Host` labels, Mute, Remove, Invite, Mute All. | Participant contextual menu (`More`: Mute, Lower Hand, Direct Message, Remove), Admit/Reject for Waiting Room, Lower All Hands. | Clicking a participant's `...` opens contextual actions; clicking `Message` opens a private DM thread in Chat. | `ParticipantsPanel.tsx`, `MeetingRoom.tsx` | `POST .../admit`, `POST .../lower-hand`, existing `mute`/`remove`/`mute-all`. |
| **Host Tools & Security** | `Mute All`, `End Meeting for All`; security toggles are static `API pending`. | Functional `Lock meeting`, `Waiting room`, `Admit/Reject`, `Allow screen share`, `Allow chat`, `Allow reactions`, `Allow unmute`, `Allow video`, `Allow rename` enforced by FastAPI + LiveKit `update_participant`. | Host toggles immediately apply server-side: locked rooms reject new guests (`403`), waiting room holds guests until admitted, disabled permissions block WS/REST/LiveKit actions. | `HostControls.tsx`, `ParticipantsPanel.tsx`, `PreJoinPage`, `MeetingRoom.tsx` | `PATCH /api/v1/meetings/{code}/settings`, `POST .../participants/{id}/admit`, WS `meeting_settings_updated`, `participant_waiting`, `admitted`. |
| **Audio & Video Controls** | Mic/Camera toggle, device switchers, Blur & Virtual Background canvas processor, `RemoteAudioRenderer`. | Speaker test tone, explicit device-switch/permission error surfacing, clean LiveKit track error recovery. | Audio `^` allows mic/speaker switch + `Test Speaker`; Video `^` allows camera switch, `Blur my background`, `Show self view`, `Video & effects settings`. | `ControlToolbar.tsx`, `VideoEffectsModal.tsx`, `useLiveKitRoom.ts` | Existing LiveKit tracks & `media_state_update` WS event. |
| **Screen Sharing** | LiveKit `setScreenShareEnabled`, active banner, `Stop Share`. | Host `allow_screen_share` enforcement (backend + LiveKit `can_publish_sources`) and explicit permission-denied/browser-error toast. | `Share` opens browser Tab/Window/Screen picker; disabled when host disallows screen sharing. | `ControlToolbar.tsx`, `VideoGrid.tsx`, `useLiveKitRoom.ts` | `PATCH .../settings` (`allow_screen_share`) + LiveKit `RoomServiceClient.update_participant`. |
| **Ended Meeting Behaviour** | Frontend `MeetingList` & `MeetingDetail` hide Copy/Start/Join for terminal meetings. | Verify backend also enforces terminal state on all meeting/chat/settings/join endpoints and read-only history remains intact. | Ended/expired/cancelled meetings cannot be joined, started, or mutated; invitation links are hidden in UI and rejected by backend (`410`). | `MeetingList.tsx`, `MeetingDetail.tsx`, `PreJoinPage` | Backend lifecycle checks in `meeting_service.py` & `host_service.py`. |
| **Recording & AI Features** | Documented in `More` menu & `docs/backend-contracts-handoff.md`. | Design-only in this stage (LiveKit Egress + S3; LiveKit Agents STT + LLM). | Not faked as working. | `ControlToolbar.tsx` (`More`) | Future Egress / STT / LLM integration. |

---

## 2. Database Changes Required

To guarantee **reliable public and private chat history across temporary WebSocket reconnects and page reloads**, **persistent raised-hand state**, **waiting-room participants**, and **server-enforced meeting security policies**, the existing 2-table schema (`meetings`, `participants`) requires:

1. **`chat_messages` Table (New Table — Justified for Persistence & Privacy Isolation):**
   - **Why:** In-memory WebSocket buffers are lost on process restart or page reload, and storing messages on `meetings` or `participants` cannot represent ordered multi-recipient threads or enforce SQL-level `sender`/`recipient` filtering.
   - **Columns:**
     - `id: String(36)` PK
     - `meeting_id: String(36)` FK -> `meetings.id` (`ON DELETE CASCADE`)
     - `sender_participant_id: String(36)` FK -> `participants.id` (`ON DELETE CASCADE`)
     - `recipient_participant_id: String(36)` nullable FK -> `participants.id` (`ON DELETE CASCADE`) — `NULL` = Public (`Everyone`), non-NULL = Private DM between `sender_participant_id` and `recipient_participant_id`.
     - `content: Text` (1–2000 chars)
     - `created_at: DateTime(timezone=True)`
   - **Indexes:** `(meeting_id, created_at)` and `(meeting_id, sender_participant_id, recipient_participant_id)`.
2. **`meetings` Additive Columns (Idempotent SQLite Migration):**
   - `is_locked: Boolean` (default `False`)
   - `waiting_room_enabled: Boolean` (default `False`)
   - `chat_permission: String(32)` (`'no_one' | 'host_only' | 'everyone' | 'everyone_and_direct'`, default `'everyone_and_direct'`)
   - `allow_screen_share: Boolean` (default `True`)
   - `allow_reactions: Boolean` (default `True`)
   - `allow_unmute: Boolean` (default `True`)
   - `allow_video: Boolean` (default `True`)
   - `allow_rename: Boolean` (default `True`)
3. **`participants` Additive Column & Waiting Status:**
   - `hand_raised: Boolean` (default `False`)
   - Extend `ck_participants_status` (or handle `'waiting'` cleanly in additive migration / table rebuild if needed—note: SQLite `CHECK` constraints cannot be altered in-place without a table rebuild; we will inspect `ck_participants_status` and perform a safe, transactional SQLite table rebuild preserving all existing rows & foreign keys!).

---

## 3. Security Implications

- **Zero-Trust Sender Identity:** `sender_participant_id` is ALWAYS derived from the authenticated WebSocket/Bearer session (`participant_token_hash`). Any `sender_id` sent by the client is ignored/rejected.
- **Strict Private DM Isolation:**
  - Private messages (`recipient_participant_id IS NOT NULL`) are ONLY pushed via `room_manager.send_to_participant` to `sender` and `recipient`.
  - They are **never** sent via `room_manager.broadcast(...)`.
  - History retrieval (`GET /api/v1/meetings/{code}/chat` or WS `chat_history`) filters strictly by `recipient_participant_id IS NULL OR sender_participant_id == caller_id OR recipient_participant_id == caller_id`. Even the **Host** cannot read guest-to-guest private messages.
- **Server-Side Permission Enforcement:**
  - `chat_permission`, `allow_reactions`, `allow_unmute`, `allow_video`, `allow_screen_share`, `is_locked`, and `waiting_room_enabled` are enforced in FastAPI REST/WebSocket handlers (and LiveKit `update_participant` where configured), never merely in frontend UI.

---

## 4. Test Cases

1. **Chat:** Public broadcast to all; private DM `A -> B` invisible to `C` and `Host`; `chat_permission` enforcement (`no_one`, `host_only`, `everyone`, `everyone_and_direct`); reconnect restores only authorized history; sender impersonation rejected.
2. **Reactions & Raise Hand:** Synchronized across participants; `allow_reactions=false` blocks guest reactions; `hand_raised` persists in `room_state` until lowered by participant or host.
3. **Host Tools & Waiting Room:** Guest receives `403` on settings/admit/lower-hand; locked meeting rejects new guest joins (`403 MEETING_LOCKED`); waiting room holds guests until admitted (`status='waiting'` -> `'joined'`).
4. **Ended Meetings:** Backend rejects chat/settings/join on `ended`/`expired`/`cancelled` meetings (`410`), and frontend hides copy/start/join actions.
