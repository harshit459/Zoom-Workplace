# VeloMeet Upgrade — Revised Audit & Hybrid Architecture Plan (`docs/upgrade-architecture-plan.md`)

> **Status:** Revised Architecture & Implementation Plan — **Awaiting Approval before any source code changes.**

---

## 1. Existing Architecture & Defect Report

### 1.1 Architecture Summary
- **Backend:** Modular FastAPI monolith (`models/`, `schemas/`, `services/`, `realtime/room_manager.py`, `routers/`) backed by SQLite (WAL + `foreign_keys=ON`).
- **Media:** LiveKit Cloud SFU (`livekit-api` on backend minting `room_admin=False` JWTs; `livekit-client` on frontend with `RemoteAudioRenderer`, `isMediaReady` gating, and graceful `Media Service Unavailable` mode).
- **Frontend:** Next.js 15 App Router, TypeScript strict mode, Tailwind CSS, Zoom Workplace-inspired light dashboard and dark meeting room.

### 1.2 Verified Defect Report

| # | Defect | Severity | Root Cause (Verified in Code) | Affected Files | Recommended Correction |
| :- | :--- | :--- | :--- | :--- | :--- |
| **1** | **Multiple participants display `Host` badge** | **Critical** | `frontend/src/lib/api.ts` unconditionally reads `getHostSecret(code)` from `localStorage` (shared across same-browser tabs) and sends `X-Host-Secret` on `/lookup` and `/join`. `meeting_service.py:405` grants `is_host=True` to every tab presenting that secret. | `api.ts`, `storage.ts`, `meeting_service.py` | Separate host vs. guest intent explicitly: invitation links default to Guest mode (never auto-send `X-Host-Secret`). Host privileges require explicit host intent (`?intent=host` / `Start` action) + server-side verification (`owner_user_id` or `host_secret`). |
| **2** | **Duplicate identity / identical video feeds** | **Critical** | 1) Browser "Duplicate Tab" clones `sessionStorage`, copying `zoom_clone_client_session_id` (`storage.ts:58-74`) so two tabs join with the same `participant.id` (LiveKit `identity`).<br>2) `ParticipantTile.tsx` does not key `<video>` by `videoTrack?.sid` or clear `el.srcObject = null` on detach.<br>3) `useLiveKitRoom.ts` does not subscribe to `LocalTrackMuted`/`LocalTrackUnmuted`. | `storage.ts`, `ParticipantTile.tsx`, `useLiveKitRoom.ts` | Implement a `BroadcastChannel` collision-detection handshake (`WHO_HAS` / `IN_USE`) so any duplicated tab detects an active collision and mints a fresh cryptographic `client_session_id` + clears cloned `join_session_*`; key `<video>` with `${participant.id}-${videoTrack?.sid ?? 'off'}`; set `el.srcObject = null` on detach; listen to `LocalTrackMuted`/`Unmuted`. |
| **3** | **Meeting title & identity inconsistency** | **High** | `page.tsx:71` creates instant meetings titled `"{storedDisplayName}'s Meeting"` (often `"Guest's Meeting"`), while Pre-Join allows entering a different display name; Tab 2 overwrites shared `zoom_clone_display_name` in `localStorage`. | `page.tsx`, `join/[identifier]/page.tsx`, `storage.ts` | Use authenticated user's profile name or neutral `"Instant Meeting"` when creating; store active room display name per tab in `sessionStorage`. |
| **4** | **Gallery layout poor for 3, 5, 8, 12, 16 participants** | **High** | `VideoGrid.tsx:17-24` uses static `grid-cols-*` + `h-full`, leaving trailing empty gaps for 3/5/8 and squishing rows below readable height for 12/16 on `1024×768` and `375×812`. | `VideoGrid.tsx`, `ParticipantTile.tsx` | Compute balanced `(cols, rows)` dynamically, preserve `aspect-video` containment, and add Gallery pagination (max 9 tiles/page on desktop, 4/page on mobile). |
| **5** | **Unstable hook identity & device errors** | **Medium** | `useLiveKitRoom` returns a fresh object literal on every render (`MeetingRoom.tsx:110,125`); `switchAudioDevice`/`switchVideoDevice` lack error handling. | `useLiveKitRoom.ts`, `MeetingRoom.tsx` | Memoize `useLiveKitRoom` return value with `useMemo`; wrap device switches in `try/catch` surfacing `mediaError`. |
| **6** | **No active screen-share banner & WS refresh latency** | **Low** | No floating `"You are sharing your screen | Stop Share"` bar; page refresh triggers `4001` -> 1s backoff -> REST `/join`. | `MeetingRoom.tsx`, `useMeetingSocket.ts` | Add floating screen-share banner; perform immediate (0ms) first REST rejoin on `4001` after reload before exponential backoff. |

---

## 2. Revised Hybrid Architecture & Authentication Flow

### 2.1 Supabase Auth Integration
- **Frontend (`@supabase/supabase-js`):**
  - Handles registration (`/register`), login (`/login`), logout, and automatic JWT refresh via `supabase.auth.onAuthStateChange`.
  - Only `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` are exposed to the browser.
  - Protected routes (`/profile`, `/settings`) redirect unauthenticated visitors to `/login?next=...`.
- **Backend (`backend/app/services/auth_service.py`):**
  - Verifies `Authorization: Bearer <supabase_jwt>` using `PyJWT`:
    - **Signature & Key Rotation:** Uses `PyJWKClient` against `${SUPABASE_URL}/auth/v1/.well-known/jwks.json` (with 1-hour cache + automatic refresh on unknown `kid`), or `SUPABASE_JWT_SECRET` when HS256 is configured.
    - **Algorithm Restriction:** Strict allowlist (`["ES256", "RS256"]` for JWKS; `["HS256"]` for HS256 secret) — never `alg="none"` or unverified decode.
    - **Claims Validated:** `exp` (expiration), `iss` (`${SUPABASE_URL}/auth/v1`), `aud` (`"authenticated"`), `sub` (valid UUID).
    - Invalid/expired tokens raise `401 AUTH_TOKEN_INVALID`.
  - `SUPABASE_SERVICE_ROLE_KEY` and `SUPABASE_JWT_SECRET` never leave the backend.

---

## 3. Revised Host Authorization & Guest Join Flows

### 3.1 Explicit Host vs. Guest Session Separation
1. **Invitation URLs Always Default to Guest Mode:**
   - Opening `/join/{invite_token}` or `/join/{meeting_code}` **never** reads or attaches `X-Host-Secret` automatically from `localStorage`.
   - Therefore, opening an invitation link in a second tab of the same browser always joins as a **Guest** (`is_host = false`).
2. **Explicit Host Join Flows:**
   - **Authenticated Owner:** On Dashboard/Meetings, clicking `Start` or `Join` on their own meeting (`owner_user_id == user.id`) sends `Authorization: Bearer <supabase_jwt>`. The backend verifies `jwt.sub == meeting.owner_user_id` and assigns `is_host = True`.
   - **Guest Creator:** Clicking `New Meeting` or `Start` from the creator's Dashboard/Meetings navigates with explicit host intent (`/join/{code}?intent=host`). Only when `intent === "host"` (or when the user clicks an explicit `"Resume as Host"` button on Pre-Join) does the frontend attach `X-Host-Secret` from `localStorage`.
3. **Server-Side Authority:**
   - The backend ignores any `is_host` or `user_id` field in request bodies.
   - If `meeting.owner_user_id` is set: `is_host = (verified_user.id == meeting.owner_user_id)`.
   - If `meeting.owner_workspace_hash` is set (guest-created): `is_host = verify_secret(X-Host-Secret, meeting.host_secret_hash)`.

---

## 4. Revised Database Design & Ownership Constraints

We preserve the **two-table SQLite schema (`meetings` and `participants`)**:

- **`meetings` additions:**
  - `owner_user_id` (`TEXT(36)`, `NULLABLE`, indexed `ix_meetings_owner_user`)
  - `owner_workspace_hash` (`TEXT(64)`, `NULLABLE`, indexed `ix_meetings_owner_workspace`)
  - **ORM & Existing-DB Enforcement:** `CheckConstraint("owner_user_id IS NULL OR owner_workspace_hash IS NULL", name="ck_meetings_single_owner")` on newly created tables, **plus** idempotent SQLite triggers (`trg_meetings_single_owner_insert`, `trg_meetings_single_owner_update` using `RAISE(ABORT, ...)` when both columns are non-NULL) created during `init_db()` so existing databases enforce the constraint without table rebuilds or data loss.
  - **Application-Level XOR Enforcement:** All newly created/scheduled meetings must have **strictly one** owner (`(owner_user_id is not None) ^ (owner_workspace_hash is not None)`).
- **`participants` additions:**
  - `user_id` (`TEXT(36)`, `NULLABLE`, indexed `ix_participants_user`) — populated from verified `jwt.sub` when an authenticated user joins.
- **Additive Migration (`database.py`):**
  - `init_db()` inspects `meetings` and `participants` via `inspect(engine).get_columns(...)` and runs idempotent `ALTER TABLE ... ADD COLUMN`, `CREATE INDEX IF NOT EXISTS`, and `CREATE TRIGGER IF NOT EXISTS` without deleting or modifying legacy rows.

---

## 5. Secure Guest-to-Account Ownership Transfer (`claim-workspace`)

- **Endpoint:** `POST /api/v1/meetings/claim-workspace`
- **Authorization:** Requires **both** valid `Authorization: Bearer <supabase_jwt>` **and** `X-Workspace-Key` (`>= 16` chars).
- **UX Confirmation:** Frontend prompts the newly signed-in user with an explicit confirmation dialog (*"Import N guest meetings from this browser to your account?"*) before calling the endpoint.
- **Atomic Execution:**
  - In a single DB transaction, finds all `Meeting` rows where `owner_workspace_hash == hash(X-Workspace-Key) AND owner_user_id IS NULL`.
  - Sets `owner_user_id = verified_user.id` and `owner_workspace_hash = NULL`.
  - **Revokes Old Guest Host Secrets While Preserving Active Guest-Host Sessions:** Rotates `host_secret_hash = hash_secret(secrets.token_urlsafe(32))` on each transferred meeting so old browser-local `host_secret`s cannot be used for future joins. Any **already active** `joined` host `Participant` (`is_host=True, status='joined'`) on that meeting has `user_id = verified_user.id` attached while preserving their existing `participant_token_hash`, WebSocket session, and LiveKit connection — avoiding any mid-meeting disconnection.
  - Meetings already owned by another account (`owner_user_id IS NOT NULL`) are never touched. Repeated calls are idempotent (`claimed_count: 0`).

---

## 6. Updated API Contracts & Frontend Routes

### 6.1 Backend REST Endpoints
- `POST /api/v1/meetings` & `POST /api/v1/meetings/schedule` & `GET /api/v1/meetings`: Accept `Authorization: Bearer <supabase_jwt>` **or** `X-Workspace-Key`. Filter strictly by `owner_user_id` (if JWT) or `owner_workspace_hash` (if guest key).
- `POST /api/v1/meetings/claim-workspace`: Transfers guest workspace meetings to authenticated account (`{ "claimed_count": N }`).
- `GET /api/v1/users/me`: Requires `Bearer <supabase_jwt>`; returns `{ "id", "email", "display_name" }`.
- `GET /api/v1/meetings/lookup` & `POST /api/v1/meetings/{code}/join`: Public; optionally accepts `Bearer <supabase_jwt>` or `X-Host-Secret` (only when `intent=host`).

### 6.2 Frontend Routes & Shared Components
- **Shared Components:** `AppShell`, `ActionGrid`, `LiveClockCard`, `MeetingList`, `MeetingDetail`, `ScheduleModal`, `JoinModal`, and the **single unified** `MeetingRoom`.
- **Guest + Auth Routes:** `/` (Home), `/meetings` (Upcoming & Previous), `/schedule`, `/join`, `/join/[identifier]`, `/room/[meetingCode]`.
- **Auth Routes:** `/login`, `/register`, `/profile` (protected), `/settings` (protected — default mic/cam preferences & display name), plus Sign Out in `AppShell`.

---

## 7. Implementation Milestones

1. **Milestone A — Meeting Room Defect Fixes & Layout Redesign:**
   - Fix host/guest session separation (`?intent=host` + no auto `X-Host-Secret` on invite links), per-tab `client_session_id` duplicate-tab protection, track-SID `<video>` keying + `srcObject = null` cleanup, dynamic Gallery grid (1–16+ with pagination), memoized `useLiveKitRoom`, and floating screen-share banner.
2. **Milestone B — Hybrid Backend Auth (Supabase JWT) & Ownership Migration:**
   - Implement `auth_service.py` (JWKS + HS256 verification), `owner_user_id` & `participants.user_id` additive migrations, unified ownership queries, `claim-workspace` with secret rotation, and `/users/me`.
3. **Milestone C — Authenticated Frontend Dashboard & Auth Flows:**
   - Add `@supabase/supabase-js`, `AuthProvider`, `/login`, `/register`, `/profile`, `/settings`, Sign Out, signed-in Home/Meetings (Upcoming & Previous), and explicit guest-workspace import modal.
4. **Milestone D — Multi-Context Playwright & LiveKit Cloud Verification:**
   - Verify all acceptance criteria across isolated Playwright browser contexts and live LiveKit Cloud at `1440×900`, `1024×768`, and `375×812`.

---

## 8. Acceptance Criteria

1. **Same-Browser Host & Guest (Separate Tabs):** Host creates meeting in Tab 1 (`Host` badge); Guest opens invite URL in Tab 2 (`is_host=false`, no `Host` badge, cannot access Host tools).
2. **Separate Browsers Host & Guest:** Host and Guest in isolated Playwright contexts join cleanly with distinct identities and roles.
3. **Two Guests:** Two guests join the same meeting; neither has `Host` badge; both see each other and the host.
4. **Duplicate Tab / Multiple Identities:** Duplicating a tab mints a distinct `client_session_id` and LiveKit `identity`; each participant tile renders its own video track without mirroring another user's feed.
5. **Authenticated Owner:** Signed-in user creates/schedules a meeting, logs in on another browser, sees it in Upcoming/Previous, and joins as `Host` via Supabase JWT.
6. **Authenticated User Joining as Guest:** Signed-in User B joins User A's meeting via invite link and is strictly a non-host participant.
7. **Workspace Transfer (`claim-workspace`):** Guest creates meeting, registers/logs in, confirms import -> meeting moves to account, old `host_secret` is revoked, and repeated/unauthorized claims fail or no-op.
8. **History Isolation:** User A's dashboard never shows User B's or Guest's meetings.
9. **Expired / Invalid JWTs:** Tampered, wrong-issuer, wrong-audience, `alg=none`, or expired Supabase JWTs return `401`.
10. **Refresh & Reconnection:** Refreshing a room tab reconnects cleanly without duplicate participant tiles.
11. **LiveKit Media & Gallery:** 1–16 participant gallery layouts render cleanly at `1440×900`, `1024×768`, and `375×812`; live LiveKit audio/video and screen sharing verified against `wss://zoom-clone-kr65qsof.livekit.cloud`.
