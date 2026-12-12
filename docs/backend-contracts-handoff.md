# VeloMeet In-Meeting UX Expansion — Gap Analysis & Backend Contracts Handoff

This document provides:
1. A **component-level gap analysis** of the current VeloMeet implementation against the Zoom Workplace meeting-room reference.
2. **Backend & WebSocket contracts** required for Claude Code to enforce host security policies, waiting room, and WebSocket-fallback chat/reactions in FastAPI.
3. **Architecture & dependency specification** for future Recording (LiveKit Egress), Live Captions, Transcript, and AI Meeting Summary features.

---

## 1. Component-Level Gap Analysis

| Area | Current Component(s) | Current State | Gap vs. Zoom Workplace Reference | Implementation Owner |
| :--- | :--- | :--- | :--- | :--- |
| **Meeting Footer** | `ControlToolbar.tsx` | Has `Mute ^`, `Stop Video ^`, `Participants (N)`, `Share Screen`, `Host tools`, `End`. | Missing Speaker (`audiooutput`) selector in Audio `^`, Video Effects link in Video `^`, `Chat` button with unread badge, `React` button + emoji/raise-hand popover, `Share ^` options, `More ...` menu, and Zoom-style icon-above-label `End` button. | Frontend (`ControlToolbar.tsx`) |
| **Chat Panel** | *(Missing)* | No in-meeting chat UI or transport exists. | Needs 320px right panel (and mobile drawer) with message history, sender + timestamp, compose input, auto-scroll, new-message pill, and empty state. | Frontend (`ChatPanel.tsx`) + LiveKit DataChannel (`useLiveKitRoom.ts`); WS fallback documented below for Backend |
| **Reactions & Raise Hand** | *(Missing)* | No emoji reactions or raise-hand state. | Needs `React` popover (`Like 👍`, `Love ❤️`, `Laugh 😂`, `Celebrate 🎉`, `Applause 👏`, `Raise Hand ✋`), animated floating stage reactions, and raised-hand indicator in `ParticipantsPanel`. | Frontend (`ReactionsOverlay.tsx`, `ParticipantsPanel.tsx`) + LiveKit DataChannel; WS fallback documented below |
| **Host Tools** | `HostControls.tsx`, `ParticipantsPanel.tsx` | Only `Mute All`, `End Meeting for All`, single `Mute`, and `Remove`. | Needs full Security & Permissions panel (`Lock meeting`, `Waiting room`, `Admit/Remove`, `Allow Screen Share`, `Allow Chat`, `Allow Reactions`, `Allow Unmute`, `Mute All`). | Frontend UI (`HostControls.tsx`) + **Backend FastAPI enforcement required** for policy flags & waiting room |
| **Video Effects** | `useLiveKitRoom.ts` | Raw camera track only; no processor UI. | Needs `VideoEffectsModal` (`None`, `Background Blur`, `Virtual Backgrounds`, `Upload Custom`) with LiveKit `TrackProcessor` & browser compatibility fallback. | Frontend (`VideoEffectsModal.tsx`, `useLiveKitRoom.ts`) |
| **Ended Meeting Actions** | `MeetingList.tsx`, `MeetingDetail.tsx` | Always renders `Copy` / `Copy ID` / `Copy Invitation` even on `ended`/`expired`/`cancelled` meetings. | Must hide `Copy Invitation`, `Copy Meeting Link`, and `Copy Meeting ID` for terminal meetings while preserving read-only history and disabled `Start`/`Join`. | Frontend (`MeetingList.tsx`, `MeetingDetail.tsx`) |
| **Future Features** | *(None)* | Not present. | Needs clean `More` menu documentation / roadmap entries for Recording, Live Captions, Transcript, and AI Meeting Summary without fake buttons. | Documentation (§3 below) + `More` menu |

---

## 2. Backend Contracts Required for Full Server Enforcement (Claude Code Handoff)

Frontend state alone **must never** be trusted for security or host permissions. While LiveKit DataChannels (`room.localParticipant.publishData`) provide real-time transport for **Chat** and **Reactions** when LiveKit is connected, the following FastAPI endpoints and WebSocket events are required for full server-side enforcement and WebSocket-only fallback:

### 2.1 Meeting Policy & Security Settings (Host-Only REST + WS Broadcast)
- **Endpoint:** `PATCH /api/v1/meetings/{meeting_code}/settings`
  - **Auth:** `Authorization: Bearer <participant_token>` (verified `is_host=True` and `status='joined'`) or `X-Host-Secret`.
  - **Request Body:**
    ```json
    {
      "is_locked": false,
      "waiting_room_enabled": false,
      "allow_screen_share": true,
      "allow_chat": true,
      "allow_reactions": true,
      "allow_unmute": true
    }
    ```
  - **Server Enforcement Rules:**
    - `is_locked=true`: `POST /api/v1/meetings/{code}/join` returns `403 MEETING_LOCKED` for new guests (hosts with valid `host_secret` or existing `rejoin_token` may still recover).
    - `allow_screen_share=false`: Server revokes `can_publish_sources` (`ScreenShare`) in LiveKit via `RoomServiceClient.update_participant` for non-host participants.
    - `allow_unmute=false`: Server rejects `media_state_update` with `is_muted=false` from non-host participants and keeps LiveKit `can_publish_sources` restricted.
    - `allow_chat=false` / `allow_reactions=false`: Server rejects `chat_message` / `reaction` WS frames from non-host participants with `403`.
  - **WebSocket Broadcast (`meeting_settings_updated`):**
    ```json
    {
      "type": "meeting_settings_updated",
      "payload": {
        "is_locked": false,
        "waiting_room_enabled": false,
        "allow_screen_share": true,
        "allow_chat": true,
        "allow_reactions": true,
        "allow_unmute": true
      }
    }
    ```

### 2.2 Waiting Room Lifecycle
- **Join Response Extension:** `POST /api/v1/meetings/{code}/join` returns `participant.status = "waiting"` when `waiting_room_enabled=true` and `!is_host`, without issuing a LiveKit room token until admitted.
- **Host Actions:**
  - `POST /api/v1/meetings/{code}/participants/{participant_id}/admit` -> sets `status="joined"`, mints LiveKit token, pushes `admitted` WS event to the waiting client.
  - `POST /api/v1/meetings/{code}/participants/{participant_id}/remove` -> denies/removes waiting participant.

### 2.3 WebSocket Relay for Chat & Reactions (Fallback When LiveKit Disabled)
- **Client -> Server:**
  - `chat_message`: `{ "type": "chat_message", "payload": { "id": "<uuid>", "text": "..." } }`
  - `reaction`: `{ "type": "reaction", "payload": { "emoji": "👍" | "❤️" | "😂" | "🎉" | "👏" } }`
  - `raise_hand`: `{ "type": "raise_hand", "payload": { "raised": true } }`
- **Server -> Client:**
  - `chat_message`: `{ "type": "chat_message", "payload": { "id": "<uuid>", "sender_id": "<pid>", "sender_name": "...", "is_host": false, "text": "...", "sent_at": "ISO-8601" } }`
  - `reaction`: `{ "type": "reaction", "payload": { "id": "<uuid>", "sender_id": "<pid>", "sender_name": "...", "emoji": "👍", "sent_at": "ISO-8601" } }`
  - `hand_state_updated`: `{ "type": "hand_state_updated", "payload": { "participant_id": "<pid>", "hand_raised": true } }`

---

## 3. Future Advanced Features — Dependencies & Required Configuration

*(Not implemented yet; no fake buttons or simulated outputs are included.)*

1. **Cloud Recording (LiveKit Egress):**
   - **Dependencies:** LiveKit Cloud Egress service enabled on project, S3-compatible object storage (AWS S3 / Cloudflare R2 / GCS).
   - **Backend Env Vars:** `EGRESS_S3_BUCKET`, `EGRESS_S3_REGION`, `EGRESS_S3_ACCESS_KEY`, `EGRESS_S3_SECRET_KEY`.
   - **Backend Contract:** `POST /api/v1/meetings/{code}/recording/start` & `/stop` calling `LiveKitAPI.egress.start_room_composite_egress(...)`, plus webhook handling for `egress_ended` to store recording metadata.
2. **Live Captions & Real-Time Transcript:**
   - **Dependencies:** LiveKit Agents (`livekit-agents`) worker with STT plugin (e.g., Deepgram Nova-2 or OpenAI Whisper) subscribed to room audio tracks, publishing `lk.transcription` data packets or WebSocket caption frames.
   - **Backend Env Vars:** `DEEPGRAM_API_KEY` (or `OPENAI_API_KEY`), `LIVEKIT_AGENT_URL`.
3. **AI Meeting Summary:**
   - **Dependencies:** Persisted `transcript_segments` table in SQLite + async background job invoking an LLM provider (e.g., Gemini API / OpenAI) after `meeting_ended`.
   - **Backend Env Vars:** `GEMINI_API_KEY` (or `LLM_API_KEY`), `LLM_MODEL`.
