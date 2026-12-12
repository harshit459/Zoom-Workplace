# Zoom Workplace UI/UX Research & VeloMeet Replication Plan (`docs/zoom-ux-research.md`)

This document records the comprehensive live browser inspection of the **Zoom Workplace Web Application** (`https://app.zoom.us/wc/home`, `https://app.zoom.us/wc/calendar`, live in-meeting client `https://app.zoom.us/wc/<id>/start`, `https://zoom.us/join`, and `https://zoom.us/meeting/schedule`) at `1440×900`, `1024×768`, and `375×812`.

---

## 1. Complete Screen Inventory

| Screen / Surface | Inspected URL / Trigger | Auth State | Key Observations |
| :--- | :--- | :--- | :--- |
| **Unauthenticated Web Shell** | `https://app.zoom.us/wc` | Unauthenticated | Centered `Zoom Workplace` lockup, 3 stacked `240×40px` buttons (`Sign In`, `Sign Up`, `Join Meeting`), top-right `Download the Zoom app` banner (`373.49×72px`). |
| **Public Join Page** | `https://zoom.us/join` | Public | Centered `max-width: 360px` form, `40px` input (`12px` radius), disabled `#EAECEF` -> active `#0D6BDE` `Join` button. Mobile hides `<h1>` to keep input above the fold. |
| **Join Meeting Modal** | `Join` tile on Home / Unauth shell | Both | `448×238px` white modal (`32px` padding), `384×40px` input with 11-digit space auto-formatting, `Cancel` (`68×32px`) + `Join` (`53.14×32px`) footer buttons on `rgba(255,255,255,0.75)` backdrop. |
| **Authenticated Home Dashboard** | `https://app.zoom.us/wc/home` | Authenticated | `64px` top bar, `80px` left rail, centered clock (`8:00 PM`) + date, `56×56px` action tiles (`New meeting`, `Join`, `Schedule`), shortcut pills, and `Today` schedule card with empty-state illustration. |
| **Schedule Meeting Dialog** | `Schedule` tile / Calendar `+` | Authenticated (`zcal.zoom.us` iframe) | `Topic` (`44px` height, blue focus ring), compact inline `Start Date` / `Start Time -> End Time` / `End Date` row, `Time zone`, `Repeat`, `Meeting ID` radio, `More Options`, and `Save` (`#0E71EB`). |
| **Calendar / Meetings View** | `https://app.zoom.us/wc/calendar` | Authenticated | Left mini-calendar sidebar + main schedule grid; `Today` button, `+` add meeting button. |
| **Settings Modal** | `Settings` (bottom of left rail) | Authenticated | `862×740px` modal with 5 left category tabs (`General`, `Audio`, `Video`, `Chat`, `My account`) at `133.9×32px`. |
| **Pre-Join Prompt** | `New meeting` click | Authenticated | `Join in Zoom Workplace app?` prompt with `Join in browser` (`118.8×32px`) and `Join in app`, followed by `Joining Meeting...`. |
| **Live In-Meeting Room** | `https://app.zoom.us/wc/<id>/start` | Authenticated (`#webclient` iframe) | Dark `#131619` canvas, `(i) Meeting Title` pill + green shield + `View` dropdown, rounded-square avatar tile, grouped bottom toolbar (`Unmute ^`, `Video ^`, `Participants ^`, `Chat ^`, `React`, `Share ^`, `Host tools`, `More`, red-icon `End`), `Participants` & `Chat` panels, `End` popover. |

---

## 2. Navigation Architecture

- **Top App Bar (`64px` height on Zoom Workplace; `56px` compact in VeloMeet):**
  - Left: Brand wordmark (`Zoom | Workplace` -> `VeloMeet Workplace`).
  - Center: Search pill (`242×32px`, `Search (Ctrl+K)`).
  - Right: Utility actions & circular/squircle user avatar (`32×32px`).
- **Left Navigation Rail (`80px` wide on Zoom Workplace; `68px` in VeloMeet):**
  - Top items (`72×56px` icon-above-label tiles): `Home`, `Meetings` / `Calendar`, `Schedule`, `Join`.
  - Bottom-pinned item: `Settings` (or preferences/display-name settings in VeloMeet).
- **Mobile (`375×812`):**
  - Zoom Workplace keeps the `80px` left rail on mobile, which causes the in-meeting `#webclient` iframe to overflow horizontally (`step_87_shot_1.png`).
  - **VeloMeet Advantage:** VeloMeet switches to a `56px` bottom navigation bar on `<768px` and full-bleed `100dvh` in-meeting room, avoiding Zoom's mobile rail-overflow bug while preserving mobile ergonomics.

---

## 3. Component Inventory

- **Shell:** `AppShell` (Top Bar, Left Rail, Mobile Bottom Bar, Display-Name Popover).
- **Dashboard:** `ActionGrid` (Orange `New Meeting`, Blue `Join`, `Schedule`, `Share Screen`), `LiveClockCard`, `MeetingList`, `ScheduleModal`, `JoinModal`, `ShareScreenModal`.
- **Meetings:** Master-detail `MeetingsPage`, `MeetingDetail`, `StatusBadge`.
- **Pre-Join:** `PreJoinPage` (Camera preview with avatar fallback, Mic/Video toggles, Display Name, Host/Guest mode badge).
- **Meeting Room:** `MeetingTopBar` (Meeting Info popover, Encryption shield, Gallery/Speaker switcher, Fullscreen), `VideoGrid` (1×1..3×3 + pagination), `SpeakerView`, `ParticipantTile`, `ControlToolbar` (Audio/Video device popovers, Participants, Share Screen, Host tools, End popover), `ParticipantsPanel`, `HostControls`, `LeaveMeetingDialog`, `RemoteAudioRenderer`.

---

## 4. Screenshot References (Observed Evidence)

All screenshots from the live Zoom Workplace inspection are stored under `C:\Users\amanp\.gemini\antigravity\brain\712cd84f-8f6f-4c3e-83a0-da91172bbfa7\browser_sandbox\screenshots\`:
- **Unauthenticated Shell & Join Modal:** `step_2_shot_1.png`, `step_4_shot_1.png`, `step_8_shot_1.png`
- **Public `/join` (1440×900 & 375×812):** `step_10_shot_1.png`, `step_12_shot_1.png`, `step_14_shot_1.png`, `step_14_shot_2.png`
- **Authenticated Home (`1440×900`, `1024×768`, `375×812`):** `step_31_shot_1.png`, `step_31_shot_2.png`, `step_31_shot_3.png`, `step_98.png`
- **Join Modal (Auth):** `step_36_shot_1.png`
- **Schedule Meeting Dialog:** `step_38_shot_1.png`, `step_40_shot_1.png`, `step_40_shot_2.png`
- **Calendar & More Menu:** `step_45_shot_1.png`, `step_45_shot_2.png`
- **Settings Modal (General/Audio/Video/Chat):** `step_47_shot_1.png`, `step_49_shot_1.png`, `step_49_shot_2.png`, `step_51_shot_1.png`
- **Live In-Meeting Room (1440×900):** `step_57_shot_1.png`, `step_96.png` (full toolbar), `step_59_shot_2.png` (Meeting Info popover), `step_65_shot_1.png` (Encryption), `step_65_shot_2.png` (View dropdown), `step_65_shot_3.png` (Audio `^` menu), `step_65_shot_4.png` (Video `^` menu), `step_65_shot_5.png` (More menu), `step_67_shot_1.png` (Host tools), `step_69_shot_1.png` (Participants panel), `step_77_shot_1.png` (Chat panel), `step_98_shot_2.png` (End popover)
- **Live In-Meeting Room (375×812):** `step_87_shot_1.png`

---

## 5. Design Tokens

| Token | Value | Usage |
| :--- | :--- | :--- |
| Primary Zoom Blue | `#0E71EB` / `#0E72ED` | Primary CTAs, `Join`/`Save`/`Schedule` tiles, focus rings |
| Hover Blue | `#0B5ED7` / `#2D8CFF` | Primary button hover & accent links |
| Pale Blue Tint | `#EBF3FE` | Secondary `Cancel` button, active nav tile, focused topic input |
| New Meeting Orange | `#FF742E` | Signature `New Meeting` rounded-square tile |
| Light Surface | `#FFFFFF` / `#F7F8FA` / `#F2F4F7` | Main canvas, sidebar rail, subtle cards |
| Borders | `#E5E7EB` / `#CDD2D9` | 1px card/shell dividers and input borders |
| Disabled State | `#EAECEF` / `rgba(82,82,128,0.09)` | Disabled `Join` button fill |
| Dark Room Canvas | `#131619` | Meeting room stage background |
| Dark Toolbar / Panel | `#1C1F24` | Bottom toolbar, Participants panel, popovers |
| Dark Tile Surface | `#22252A` / `#2D3138` | Video-off tile, hover pills, borders |
| Active Speaker / Share | `#23B559` | Active speaker ring, encryption shield, `Share` icon |
| End / Muted Red | `#E02828` | `End Meeting for All`, `End` icon, muted mic indicator |

---

## 6. Typography Specifications

- **Font Family:** Geometric sans-serif (`Inter` via `next/font/google` as open-source equivalent to Zoom's `Suisse` / `Internacional`), with `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif` fallback.
- **Scale:**
  - Dashboard Clock: `36px–40px` bold, `tabular-nums`
  - Page `<h1>` (`Join Meeting`, `Meetings`): `22px–24px` semibold (`26.4px` line-height)
  - Modal Title (`Join Meeting`, `Schedule Meeting`): `18px` semibold
  - Primary Input & Button (`40px` height): `15px` input / `16px` button
  - Body / Labels: `13px–14px` medium/regular
  - Toolbar Labels / Tile Name Pill: `11px–12px` medium

---

## 7. Layout Measurements

- **Join Modal:** `448 × 238px` card, `32px` padding, `384 × 40px` input, `32px` gap to right-aligned `68×32px` `Cancel` + `53×32px` `Join` buttons (`16px` gap).
- **Public `/join`:** `max-width: 360px`, `40px` input/button height, `12px` radius, `10px` label-to-input gap, `16px` input-to-terms and terms-to-button gaps.
- **Home Action Tiles:** `56×56px`–`64×64px` rounded squares (`16px` radius).
- **Meeting Room:** `48px` top bar, flexible dark stage, `320px` right Participants panel, `64–68px` bottom toolbar with `48px`-tall icon-above-label controls.

---

## 8. Responsive Behavior

- **Desktop (`1440×900`):** Full left rail + top bar, centered or balanced 2-column dashboard, full bottom toolbar with all center controls (`Participants`, `Share`, `Host tools`, `End`) and `320px` side panel.
- **Laptop (`1024×768`):** Compact padding, `16:9` aspect-ratio preserved on video tiles even when Participants panel is open.
- **Mobile (`375×812`):**
  - Dashboard switches left rail to `56px` fixed bottom nav with `pb-20` scroll clearance.
  - `/join` hides desktop `<h1>` to keep input and `Join` button above the fold.
  - Meeting Room uses full-width stage, compact icon-only View switcher, full-screen slide-over Participants drawer, and single-row bottom toolbar.

---

## 9. Interaction Behavior

- **Auto-formatting / Validation:** `Join` button stays disabled (`#EAECEF`) until input is non-empty; errors render inline without modal collapse.
- **Meeting Info Popover:** Clicking `(i) Meeting Title` opens a dark `#1C1F24` popover with `Invite Link` + single-click Copy button, `Meeting ID`, and `Host`.
- **End Meeting Popover:** Clicking `End` opens a compact dark popover above the button with `End Meeting for All` (red, host only), `Leave Meeting` (dark), and `Cancel`.
- **Device Selectors (`^`):** Clicking `^` next to Mute or Video opens a dark `#1C1F24` menu above the toolbar listing available microphones/cameras.

---

## 10. Loading, Empty & Error States

- **Loading:** Pulse skeleton cards matching meeting row dimensions; `"Preparing session..."` on Pre-Join while `BroadcastChannel` tab-uniqueness handshake resolves.
- **Empty:** Centered calendar/umbrella-style muted icon + `"No meetings scheduled"` + direct `"Schedule a meeting"` CTA.
- **Error:** Crisp 1px `#FECACA` / `#FEF2F2` banner with retry action; explicit `Ended`, `Expired`, `Cancelled`, `Not Started`, and `Removed by Host` full-screen states.

---

## 11. Public vs. Authenticated Zoom Differences

- **Public (`zoom.us/join`, `app.zoom.us/wc`):** Minimalist single-purpose Join form or 3-button landing shell with `Download the Zoom app` banner.
- **Authenticated (`app.zoom.us/wc/home`):** Persistent `64px` top bar + `80px` left navigation rail, centered clock + action tiles + daily schedule card, rich Schedule dialog, Settings modal, and embedded `#webclient` meeting room.

---

## 12. Relevant Elements for VeloMeet (Guest-Only)

- **Adopted:**
  - `Inter` geometric sans-serif typography across all views (fixing current serif fallback).
  - Zoom's `Home` visual hierarchy (centered or balanced clock + action tiles + schedule card) adapted for workspace-scoped guest history.
  - `JoinModal` exact `32px` padding, `40px` input, `Cancel`/`Join` footer proportions (without glassmorphism blur).
  - `ScheduleModal` compact inline date/time row + blue-tinted focus styling + styled Duration select.
  - `Pre-Join` `#22252A` avatar fallback when camera is off + `"Start Meeting"` CTA in host mode.
  - `MeetingRoom` `16:9` tile proportions, Meeting Info popover URL truncation + inline copy button, Participants panel 3-pill/2-pill dark footer, and Zoom-style icon-above-label `End` button + dark `End` popover.

---

## 13. Zoom Features Out of Scope (Require Unsupported Backend Features)

These observed Zoom Workplace features are **not** implemented or faked because this application is intentionally guest-only without user accounts or external media/AI services:
- **User Accounts / SSO / Profile / Contacts / Upgrade / Admin Center:** Intentionally excluded per guest-only product direction.
- **Team Chat (persistent workspace-level messaging across meetings):** Excluded; **in-meeting chat** (SQLite-persisted public `Meeting Group Chat` and isolated private direct messages, Zoom `To:` dropdown, `Who can see your messages?` popover, host `Participants Can Chat with:` menu, and `Chat ^` → `Show Chat Previews`) **is** implemented.
- **Cloud Recordings, AI Companion Summaries, My Notes, Whiteboards, Breakout Rooms, Live Captions:** Require LiveKit Egress, STT/LLM agents, or collaborative backends not present in this repository. (**Reactions** including `👏`/`👍`/`😂`/`😮`/`❤️`/`🎉`, **Raise/Lower Hand** with floating `Lower hand` pill, **Waiting Room**, **Lock Meeting**, **Host Tools**, and unified dark **Settings** modal with Audio/Video/Background tabs **are** implemented.)
- **External Calendar Sync (Google/Outlook) & Recurring Meetings:** Backend `meetings` schema supports single `scheduled_start_at` + `duration_minutes` only.
