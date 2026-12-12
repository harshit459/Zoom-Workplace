# Frontend Implementation Blueprint — Milestone 3 (`docs/frontend-implementation-plan.md`)

This blueprint defines the exact UI/UX, component architecture, TypeScript contracts, and staged implementation plan for **Milestone 3 (Frontend Foundation & Zoom-Replica Dashboard)**.

---

## 1. Resolution of UI Reference Inconsistencies & Open Questions

### 1.1 Navigation Layout: Top Bar vs. Left Rail
- **Directly Observed Evidence (`UI_REFERENCE.md`):**
  - `https://zoom.us/join` uses a minimal `55.6px` white top header (wordmark left, `Support` + `Sign Up Free` right).
  - `https://app.zoom.us/wc` (unauthenticated) renders a centered `Zoom Workplace` landing screen and elevated `Join Meeting` modal (`rgba(255,255,255,0.75)` backdrop).
  - Authenticated Zoom Workplace views (`Home`, `Meetings`, `Schedule`) are gated behind `https://zoom.us/signin#/login` and were **not** directly inspected.
- **Official Support Reference (`KB0064261`, `KB0064516`):**
  - The authenticated Zoom Workplace web/desktop app uses **both** a compact **Top App Bar (`56px`)** (app identity on left, display-name/avatar pill on right) **and** a **Left Navigation Rail (`68px` width)** containing `Home`, `Meetings`, and `Schedule`.
- **Recommendation (Resolved Layout):**
  - On desktop/laptop (`>= 768px`): Render the **56px Top App Bar (`#FFFFFF`, `1px solid #E5E7EB`)** + **68px Left Navigation Rail (`#F7F8FA`, `1px solid #E5E7EB`)** with `Home`, `Meetings`, and `Schedule` icon+label items (active item tinted `#EBF3FE` with `#0E72ED` icon/text).
  - On mobile (`< 768px`): Collapse the left rail into a fixed **56px Bottom Tab Bar** (`Home`, `Meetings`, `Schedule`) while keeping the compact `52px` top header.

### 1.2 Instant Meeting Navigation Before Milestone 4
- Milestone 4 implements the full dark-mode Meeting Room (`/room/[meetingCode]`).
- **Milestone 3 Behavior:** Clicking **New Meeting** creates the meeting via `POST /api/v1/meetings`, saves `host_secret` to `localStorage`, and navigates to `/join/{meeting_code}` (or directly to a **Milestone 3 Room Handoff Page** at `/room/{meeting_code}` after passing through Pre-Join).
  - Specifically, `/room/{meeting_code}` in Milestone 3 renders a clean **Room Ready / Milestone 3 Handoff Card** displaying the meeting title, formatted `meeting_code` (`842 910 3341`), `Copy Invitation Link` button, verified Host/Participant badge, and a clear notice that live audio/video/WebSocket room controls are implemented in Milestone 4, with a `Back to Dashboard` button. No fake video tiles or fake media controls are rendered.

### 1.3 Share Screen Dashboard Tile Before Milestone 4
- In Zoom Workplace, the 4th action tile (`Share Screen`, `#0E72ED`) opens a modal prompting for a Meeting ID / Sharing Key.
- **Milestone 3 Behavior:** Clicking **Share Screen** opens Zoom's **Share Screen / Quick Join Modal** with a Meeting ID input and a clear inline note (`"Live screen sharing activates in Milestone 4"`). Submitting a valid Meeting ID validates via `/lookup` and routes to `/join/{meeting_code}` (Pre-Join).

### 1.4 Accessing Stored Host Authority for Scheduled Meetings
- On `POST /api/v1/meetings` or `POST /api/v1/meetings/schedule`, the frontend stores `host_secret` in `localStorage` under `zoom_clone_host_secret_{meeting_code}`.
- On the Dashboard and Meetings views, the client checks `hasHostSecret(meeting.meeting_code)`:
  - **When present:** `scheduled` meetings show **Start** (`#0E72ED` primary button) and **Cancel** (`DELETE /api/v1/meetings/{code}` with `X-Host-Secret`).
  - **When absent:** `scheduled` meetings show **Join** (routing to `/join/{meeting_code}`), and `X-Host-Secret` is omitted.

---

## 2. Page-by-Page Frontend Breakdown

### A. Dashboard / Home (`/`)
- **Top App Bar (`56px`, `#FFFFFF`, `1px solid #E5E7EB`):**
  - Left: Original neutral app mark + wordmark (e.g., **VeloMeet Workplace**, never Zoom's trademarked logo).
  - Right: Editable **Display Name Pill** (avatar initials + current display name, defaulting to `"Guest"` if unset; clicking opens an inline popover to update `zoom_clone_display_name` in `localStorage`).
- **Left Column (Action Grid — 2×2 centered within left pane):**
  1. **New Meeting** (`64×64px`, `16px` radius, `#FF742E`, hover `#F0641E`, white camera icon + small dropdown chevron to `Copy Meeting ID` / start).
  2. **Join** (`64×64px`, `16px` radius, `#0E72ED`, hover `#0B5ED7`, white `+` square icon; opens Join Meeting modal).
  3. **Schedule** (`64×64px`, `16px` radius, `#0E72ED`, white calendar icon; opens Schedule Meeting modal).
  4. **Share Screen** (`64×64px`, `16px` radius, `#0E72ED`, white share-arrow icon; opens Share Screen modal).
- **Right Column (`#FFFFFF` / `#F7F8FA` panel, `1px solid #E5E7EB`, `12px` radius):**
  - **Live Clock & Date Banner:** Signature Zoom large tabular clock (`HH:MM` + AM/PM) and formatted local date (`Saturday, December 12, 2026`).
  - **Upcoming & Recent Meetings Feed:**
    - Lists `upcoming` (`scheduled`) meetings first, followed by `recent` (`active`, `ended`, `expired`, `cancelled`).
    - Each row shows: Title, formatted time range + duration, formatted `meeting_code` (`842 910 3341`), status badge, and inline actions (`Start`/`Join`, `Copy Invite`, and `Cancel` if host of `scheduled`).
  - **Explicit States:**
    - *Loading:* 3 crisp skeleton rows matching row height.
    - *Empty:* Zoom-style subtle illustration/icon + `"No upcoming meetings"` + `"Schedule a meeting"` link.
    - *Error:* Inline `#FEF2F2` banner with error message and `Retry` button.

### B. Meetings Page (`/meetings`)
- **Two-Pane Master–Detail Layout (Desktop) / Stacked (Mobile):**
  - **Left Pane (`360px`):** Segmented toggle (`Upcoming` | `Recent`), scrollable list of meetings from `GET /api/v1/meetings`, loading/empty/error states.
  - **Right Detail Inspector:**
    - Meeting Title, Status badge (`scheduled` / `active` / `ended` / `expired` / `cancelled`), Scheduled Date/Time + Duration (or `Started at`), Host Display Name, Description (if present).
    - **Meeting ID** (`842 910 3341`) with `Copy ID` button.
    - **Invite Link** (`invite_url`) with `Copy Invitation` button (shows `"Copied!"` feedback for 2s).
    - **Action Bar:** `Start` (if host & `scheduled`) or `Join` (if `active`), plus `Cancel Meeting` (if host & `scheduled`, with confirmation prompt calling `DELETE /api/v1/meetings/{code}`).

### C. Schedule Meeting (`/schedule` & Schedule Modal)
- Accessible both as a modal from the Home **Schedule** tile and as a dedicated `/schedule` route from the navigation rail.
- **Fields (Replicating Zoom's `Schedule Meeting` dialog):**
  - `Topic` (`title`, required, 1–120 chars, default `"Team Meeting"` or `"<DisplayName>'s Meeting"`).
  - `Description` (optional, textarea, max 1000 chars).
  - `Date` (`YYYY-MM-DD`) & `Start Time` (`HH:MM`) combined into UTC ISO-8601 `scheduled_start_at`.
  - `Duration` select (`15`, `30`, `45`, `60`, `90`, `120` minutes; backend accepts `15..480`).
  - `Time Zone` (read-only display of `Intl.DateTimeFormat().resolvedOptions().timeZone` so users know local time is converted to UTC).
  - `Host Name` (pre-filled from `localStorage` display name, editable, 1–60 chars).
- **Buttons & States:**
  - `Cancel` (pale blue `#EBF3FE` / `#0E71EB` text) and `Save` (`#0E72ED` white text).
  - Client-side + backend `400 VALIDATION_ERROR` display (e.g., past start time).
  - On `201 Created`: stores `host_secret` in `localStorage`, refreshes meeting list, and shows a crisp confirmation card with `Copy Invitation` and `Done`.

### D. Join Meeting (`/join` & Join Modal)
- **Modal (from Home `Join` tile, matching `app.zoom.us/wc`):**
  - Translucent backdrop (`rgba(255, 255, 255, 0.75)`), elevated white card (`16px` radius).
  - `"Join Meeting"` title, `"Meeting ID or Personal Link Name"` input (`40px` height, `12px` radius).
  - Disabled `#EAECEF` `Join` button until non-empty input; transitions to `#0E71EB` when ready.
  - Submits `GET /api/v1/meetings/lookup?identifier=...` (extracting `invite_token` if user pastes a full `/join/{token}` URL).
- **Dedicated `/join` Page (matching `https://zoom.us/join`):**
  - Centered `360px` form (`#join-form`), `40px` input & button height, `12px` radius, `#0E71EB` focus ring, terms text, and clear error banners for:
    - `404 MEETING_NOT_FOUND`: *"Invalid meeting ID or invitation link."*
    - `410 MEETING_ENDED`: *"This meeting has been ended by the host."*
    - `410 MEETING_EXPIRED`: *"This meeting has expired."*
    - `410 MEETING_CANCELLED`: *"This scheduled meeting was cancelled by the host."*
    - `200` with `can_join: false` (`MEETING_NOT_STARTED`): *"Waiting for the host to start this meeting."* (with a `Check Again` button).

### E. Pre-Join Screen (`/join/[identifier]`)
- **Initial Load:** Calls `GET /api/v1/meetings/lookup?identifier=...` (passing `X-Host-Secret` if stored for that meeting). Handles `404` / `410` / `MEETING_NOT_STARTED` with dedicated Zoom-styled state cards.
- **When Joinable (`can_join: true`):**
  - Displays Meeting Title, Host Name, and formatted Meeting ID.
  - **Browser Camera Preview (`<video>`):** Requests `navigator.mediaDevices.getUserMedia({ video: true, audio: true })` cleanly; handles permission denied / no camera gracefully with avatar initials fallback and clear permission message (never crashes).
  - **Media Preference Toggles:** `"Mute my microphone"` (`initial_muted`) and `"Turn off my video"` (`initial_video_on`) checkboxes/toggles synced to the preview stream.
  - **Display Name Input (Required):** Pre-filled from `localStorage` (`zoom_clone_display_name`), validated non-blank (1–60 chars).
  - **Join CTA (`#0E71EB`):** Calls `POST /api/v1/meetings/{meeting_code}/join` with `{ display_name, client_session_id, initial_muted, initial_video_on }` and `X-Host-Secret` (if stored).
  - On `200 OK`: saves `participant_token` and join session metadata in `sessionStorage` (for Milestone 4 handoff) and routes to `/room/{meeting_code}`. Handles `403 PARTICIPANT_REMOVED` with a clear *"You were removed by the host"* state.

---

## 3. Component Architecture

```text
frontend/src/
├── app/
│   ├── layout.tsx                  # Inter font, light/dark surface wrapper
│   ├── globals.css                 # Tailwind + Zoom design tokens
│   ├── page.tsx                    # Home Dashboard (2x2 tiles + clock + feed)
│   ├── meetings/page.tsx           # Meetings list + detail inspector
│   ├── schedule/page.tsx           # Dedicated Schedule view
│   ├── join/page.tsx               # Public Join by ID/Link (zoom.us/join)
│   ├── join/[identifier]/page.tsx  # Pre-Join screen (preview + display name)
│   └── room/[meetingCode]/page.tsx # Milestone 3 handoff placeholder (full room in M4)
├── components/
│   ├── ui/                         # Customized shadcn primitives (Button, Dialog, Input, Badge)
│   ├── layout/
│   │   └── AppShell.tsx            # 56px Top Bar + 68px Left Rail (mobile bottom bar)
│   └── dashboard/
│       ├── ActionGrid.tsx          # 2x2 New Meeting / Join / Schedule / Share Screen
│       ├── LiveClockCard.tsx       # Tabular clock + date banner
│       ├── MeetingList.tsx         # Upcoming & Recent feed (loading/empty/error)
│       ├── MeetingDetail.tsx       # Inspector pane (copy ID/invite, start/join/cancel)
│       ├── JoinModal.tsx           # app.zoom.us/wc Join Meeting modal
│       ├── ShareScreenModal.tsx    # Share Screen quick-join modal
│       └── ScheduleModal.tsx       # Schedule Meeting dialog/form
├── lib/
│   ├── api.ts                      # Typed fetch wrapper + ApiClientError
│   ├── storage.ts                  # host_secret_{code}, client_session_id, display_name
│   └── formatters.ts               # formatMeetingCode (842 910 3341), UTC -> local date/time
└── types/
    └── meeting.ts                  # Exact TS interfaces matching backend schemas
```

- **State Management:** React hooks (`useState`, `useEffect`, `useCallback`) + `localStorage`/`sessionStorage` utilities. No Redux, Zustand, or external state libraries.

---

## 4. Backend Integration Mapping

All TypeScript interfaces in `src/types/meeting.ts` mirror `backend/app/schemas/meeting.py` (`MeetingSummary`, `CreateMeetingResponse`, `MeetingListResponse`, `MeetingLookupResponse`, `JoinMeetingResponse`, `ParticipantPublic`, `LiveKitJoinInfo`, `CancelMeetingResponse`).

| User Action | HTTP Method & Endpoint | Headers | Request / Query | Response |
| :--- | :--- | :--- | :--- | :--- |
| Create Instant Meeting | `POST /api/v1/meetings` | — | `{ title?, host_display_name }` | `CreateMeetingResponse` (`meeting`, `host_secret`) |
| Schedule Meeting | `POST /api/v1/meetings/schedule` | — | `{ title, description?, host_display_name, scheduled_start_at, duration_minutes }` | `CreateMeetingResponse` |
| Load Dashboard / Meetings | `GET /api/v1/meetings` | — | `?filter=all&limit=20` | `MeetingListResponse` (`upcoming`, `recent`) |
| Validate ID / Invite Link | `GET /api/v1/meetings/lookup` | Optional `X-Host-Secret` | `?identifier=...` | `MeetingLookupResponse` (`can_join`, `join_blocked_reason`) |
| Join / Start Meeting | `POST /api/v1/meetings/{code}/join` | Optional `X-Host-Secret` | `{ display_name, client_session_id, initial_muted, initial_video_on }` | `JoinMeetingResponse` |
| Cancel Scheduled Meeting | `DELETE /api/v1/meetings/{code}` | Required `X-Host-Secret` | — | `CancelMeetingResponse` (`{ status: "cancelled" }`) |

---

## 5. Visual Design Specification

- **Font:** `Inter` via `next/font/google`, `font-variant-numeric: tabular-nums` for clocks and meeting codes.
- **Exact Tokens:**
  - Primary Blue: `#0E71EB` / `#0E72ED` (hover `#0B5ED7`, bright `#2D8CFF`)
  - New Meeting Orange: `#FF742E` (hover `#F0641E`)
  - Disabled Fill: `#EAECEF` with `#8A9099` text
  - Cancel / Subtle Pill Fill: `#EBF3FE` with `#0E71EB` text
  - Surfaces: `#FFFFFF` (main), `#F7F8FA` (rail/panels), `#E5E7EB` (`1px` borders)
  - Text: `#131619` (primary), `#68687B` (secondary/legal)
- **Dimensions & Radii:**
  - Inputs & Primary Buttons: `40px` height, `12px` border-radius (`15px` input font, `16px` button font)
  - Join Form max-width: `360px` centered
  - Action Tiles: `64×64px`, `16px` border-radius
  - Modals: `16px` border-radius, `rgba(255, 255, 255, 0.75)` or `rgba(19, 22, 25, 0.4)` backdrop, `0 12px 32px rgba(0, 0, 0, 0.12)` shadow
- **Responsive Breakpoints:**
  - `1440px` (Desktop): Left rail + two-column Home / Master–Detail Meetings.
  - `1024px` (Laptop): Left rail + fluid two-column layout.
  - `375px` (Mobile): `52px` compact top bar + `56px` bottom tab bar + single-column stack; `40px` touch-friendly inputs/buttons.

---

## 6. Milestone 3 Implementation Sequence

1. **Stage 1 — Next.js Setup & Design System:** Scaffold `frontend/` (Next.js App Router, TypeScript `strict: true`, Tailwind CSS, `lucide-react`, customized shadcn primitives), `.env.example`, `src/types/meeting.ts`, `src/lib/api.ts`, `src/lib/storage.ts`, `src/lib/formatters.ts`. *Acceptance:* `npm run build` & `tsc --noEmit` pass.
2. **Stage 2 — AppShell & Navigation:** Build `56px` Top Bar (editable display name pill) + `68px` Left Rail (mobile bottom bar) across `/`, `/meetings`, `/schedule`, `/join`. *Acceptance:* Active tab states and responsive breakpoints verified at `1440px`, `1024px`, `375px`.
3. **Stage 3 — Home Dashboard (Action Grid, Clock, Meeting Feed):** Build `ActionGrid`, `LiveClockCard`, and `MeetingList` wired to `GET /api/v1/meetings` and `POST /api/v1/meetings`. *Acceptance:* Loading/empty/error states verified; instant meeting creates and persists `host_secret`.
4. **Stage 4 — Meetings Inspector & Schedule Workflow:** Build `/meetings` detail inspector (copy ID/invite, start/join/cancel) and `ScheduleModal` + `/schedule` page wired to `POST /api/v1/meetings/schedule` and `DELETE /api/v1/meetings/{code}`. *Acceptance:* Scheduled meetings persist across reload and cancel transitions to `cancelled`.
5. **Stage 5 — Join Flow, Pre-Join Screen & Room Handoff:** Build `/join`, `JoinModal`, `ShareScreenModal`, `/join/[identifier]` (camera preview, device permission fallback, display name, join CTA), and `/room/[meetingCode]` Milestone 3 handoff card. *Acceptance:* All error codes (`404`, `409`, `410`, `403`) render accurate Zoom-styled states.
6. **Stage 6 — Full E2E & Visual QA:** Run `npm run lint`, `npm run build`, and verify all flows against live FastAPI backend at `1440px`, `1024px`, and `375px`.

---

## 7. Unresolved Ambiguities Reported

1. **Authenticated Zoom Workplace Home Grid Spacing:** Because `app.zoom.us/wc` requires sign-in, exact pixel padding inside the authenticated Home tab could not be measured via DOM; spacing follows the directly measured `zoom.us/join` / `app.zoom.us/wc` modal proportions and `KB0064261` layout structure.
2. **Milestone 4 Room Handoff:** Until Milestone 4 builds the live dark-mode room, `/room/[meetingCode]` intentionally displays a clean Milestone 3 handoff summary rather than fake video tiles.
