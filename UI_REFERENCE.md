# Zoom Web Application — UI/UX Reference (`UI_REFERENCE.md`)

This document records the direct visual, structural, and CSS/layout inspection of the official Zoom web presence and public web client (`https://zoom.us/`, `https://zoom.us/join`, `https://app.zoom.us/wc`), supplemented by official Zoom Support documentation (`https://support.zoom.com/`) for authenticated-only views.

> **Authentication Limitation Notice:**
> - Accessing `https://zoom.us/start/videomeeting` (Host a meeting), `https://zoom.us/meeting/schedule`, and the authenticated **Zoom Workplace Web App** dashboard (`Home`, `Meetings`, `Schedule`, and live `In-Meeting` room) requires signing in at `https://zoom.us/signin#/login`.
> - In accordance with project rules, no authentication bypass was attempted. Authenticated dashboard and in-meeting details below are sourced strictly from official Zoom Support articles (`KB0064261`, `KB0064516`, `KB0060700`, `KB0065164`, `KB0062674`, `KB0063672`, `KB0065566`) and their embedded official Zoom UI diagrams.

---

## 1. Color Palette & Typography

### Verified Color Tokens
| Token / Usage | Hex / Value | Where Observed |
| :--- | :--- | :--- |
| **Primary Zoom Blue** | `#0E71EB` / `#0E72ED` | Active `Join` button, links (`Terms of Services`, `Privacy Statement`, `English ▾`), focus border on inputs, `Sign Up Free` CTA |
| **Bright / Hover Blue** | `#2D8CFF` | Primary interactive hover/accent states |
| **New Meeting Orange** | `#FF742E` | Signature Zoom Workplace `New Meeting` action tile |
| **Page Background (Light)** | `#FFFFFF` | `zoom.us/join` and `app.zoom.us/wc` landing canvas |
| **Disabled Button Fill** | `#EAECEF` (cool light gray) | `Join` button when Meeting ID is empty or invalid (`< 11` digits on `zoom.us/join`) |
| **Secondary / Cancel Fill** | `#EBF3FE` / pale blue tint | `Cancel` button in `app.zoom.us/wc` Join Meeting modal; `Download the Zoom app` top-right banner |
| **Primary Text (Light Mode)** | `#131619` / `#222230` | `Join Meeting` headings, labels, modal titles |
| **Secondary / Legal Text** | `#68687B` | `.links` legal copy and footer copyright |
| **Input Border (Default)** | `#D1D5DB` / `#CDD2D9` | Rounded text inputs on `zoom.us/join` and `app.zoom.us/wc` |
| **Marketing Hero Navy** | `#1E2C67` | `www.zoom.com` top navigation & hero background |
| **Meeting Room Canvas (Dark)** | `#131619` | Official in-meeting video stage background |
| **Meeting Room Toolbar** | `#1C1F24` | Bottom control bar in-meeting |
| **Video Tile Surface** | `#22252A` | Participant tile background when video is off |
| **Active Speaker / Share Green** | `#23B559` | Active speaker tile border & `Share` screen toolbar icon |
| **End / Muted Badge Red** | `#E02828` | `End` meeting button & muted microphone badge |

### Typography
- **Loaded Font Families:** `internacional.min.css`, `suisse.min.css` (Zoom's `Suisse` / `Internacional` geometric sans-serif; `Inter` is the closest open-source web equivalent for implementation).
- **Measured Font Sizes (`zoom.us/join`):**
  - `<h1>` (`Join Meeting`): `26.4px` line-height, bold, centered (`#131619`).
  - Field Label (`Meeting ID or Personal Link Name`): `14px`–`15px`, medium weight.
  - Text Input (`.form-control.input-lg.confno`): **`15px`**, left-aligned.
  - Primary Button (`#join-conf .btn.user`): **`16px`**, `line-height: 31px`.
  - Legal / Terms Links (`.links`): **`16px`** (inline CSS), `#68687B` prose with `#0E71EB` links.

---

## 2. Page-by-Page Layout & Measured Dimensions

### 2.1 Public Join Page (`https://zoom.us/join`)
- **Desktop (`1440×900`)**:
  - **Header (`1400 × 55.6px`):** White background, Zoom blue wordmark on the far left, `Support` outlined pill + `Sign Up Free` solid blue pill on the far right.
  - **Main Content (`#content_container`, `min-height: 600px`):**
    - Centered `<h1>` `"Join Meeting"` (`480 × 26.4px` at `y=186`).
    - Centered Form (`#join-form`, `max-width: 360px`, `height: 274px` at `x=540, y=260.4`):
      - Label `"Meeting ID or Personal Link Name"` (`232.44 × 20px`, `10px` gap above input).
      - Input (`360 × 40px`, `border-radius: 12px`, placeholder `"Enter Meeting ID or Personal Link Name"`, `#0E71EB` focus outline).
      - Terms text (`360 × 40px`, `16px` below input): `"By clicking \"Join\", you agree to our Terms of Services and Privacy Statement"`.
      - Primary **Join** button (`360 × 40px`, `border-radius: 12px`, `16px` below terms text).
    - Secondary link (`"Join a meeting from an H.323/SIP room system"`, `72.8px` below Join button, `#0E71EB`).
  - **Footer (`1440 × 56px` at `y=844`):** Centered copyright, `Privacy & Legal Policies` link, and `English ▾` dropdown (`min-width: 240px; padding: 8px; border-radius: 8px; box-shadow: 0 6px 12px rgb(0 0 0 / 18%)`).
- **Button State Behavior:**
  - Empty or `< 11` digits → disabled cool-gray (`#EAECEF`) button.
  - Valid 11-digit Meeting ID → transitions to solid Zoom Blue (`#0E71EB`) with white text.

### 2.2 Zoom Workplace Web Client — Unauthenticated Shell (`https://app.zoom.us/wc`)
- **Landing Screen (`1440×900`):**
  - Top-right callout card (`373.49 × 72px` at `x=482.91, y=6`, pale blue tint): `"Download the Zoom app"`.
  - Centered `Zoom Workplace` lockup + 3 stacked **`240 × 40px`** rounded buttons (`border-radius: 10px–12px`):
    1. **Sign In** (solid `#0E71EB`, white text)
    2. **Sign Up** (white background, `1px` gray border)
    3. **Join Meeting** (white background, `1px` gray border)
  - Minimal centered footer: `About Zoom | English ^`.
- **Join Meeting Modal (Triggered by clicking `Join Meeting`):**
  - Translucent backdrop (`rgba(255, 255, 255, 0.75)`).
  - Centered elevated white card (`border-radius: ~16px`, subtle drop shadow).
  - Contains `"Join Meeting"` title, `"Meeting ID or Personal Link Name"` rounded input (`40px` height), and bottom-right action row: pale-blue **Cancel** button + disabled gray **Join** button.

### 2.3 Homepage & Top Navigation (`https://www.zoom.com/`)
- **Top Bar (`78px` height):** Dark navy bar with white logo (`114 × 26.06px`), left product/AI/solutions/pricing links, and right utility cluster: `Meet ▾` (`70 × 36.1px`), `Sign In`, `Support`, `Contact Sales` (`135.46 × 46px` white pill), `Sign Up Free` (`127.51 × 46px` blue pill).
- **`Meet ▾` Dropdown (`183.63 × 36px` per row):**
  1. `Join a meeting` → `/join`
  2. `Host a meeting` → `/start/videomeeting` (redirects to `/signin#/login`)
  3. `Schedule a meeting` → `/meeting/schedule`
  4. `Download app` → `/download`

### 2.4 Authenticated Zoom Workplace Dashboard (via Official Support `KB0064261`, `KB0064516`, `KB0060700`)
- **Navigation Architecture:**
  - Top app bar with history controls, Global Search, `Downloads`, `Activity Center`, `Profile` avatar.
  - Left navigation rail: `Home`, `Meetings` / `Calendar`, `Schedule`, `Settings`.
- **Home Tab:**
  - Left action area: 4 primary rounded-square tiles (`64px × 64px`, `16px` radius): **New Meeting** (`#FF742E` orange), **Join** (`#0E72ED` blue), **Schedule** (`#0E72ED` blue), **Share Screen** / **New note**.
  - Right panel: Live clock & date header card + chronological **Upcoming & Recent Meetings** list with `Start`, `Join`, and `Copy Invitation` buttons.
- **Schedule Meeting Dialog (`New event`):**
  - Fields: `Topic`, `Date` & `Start Time`, `Duration` selector, `Timezone`, `Description` / agenda, `Meeting ID` (Generate Automatically), `Security` options, `Video` (Host/Participant on/off), `Save` (`#0E72ED`) and `Cancel` buttons.

---

## 3. Meeting Room Layout (via Official Support `KB0065164`, `KB0062674`, `KB0063672`, `KB0065566`)

- **Top Bar (Dark Overlay):**
  - Top-left: Green `Enhanced encryption` shield icon + Meeting Title.
  - Top-right: `Select a view` dropdown (`Speaker`, `Gallery` up to 25/49 tiles, `Dynamic gallery`, `Hide self view`, `Hide non-video participants`, `Fullscreen`).
- **Video Stage (`#131619`):**
  - **Gallery View:** Equal-sized rounded video tiles (`8px` radius, `#22252A` when video is off with centered avatar/initials), active speaker highlighted with `#23B559` border, bottom-left dark translucent name pill (`rgba(19, 22, 25, 0.72)`) showing red muted mic icon (`#E02828`) when muted.
  - **Speaker View:** Large active speaker stage with horizontal thumbnail strip.
- **Bottom Control Toolbar (`#1C1F24`):**
  - **Left Group:** `Audio / Mute` (with `^` device selector), `Video` (with `^` camera selector).
  - **Center Group:** `Participants` (with live count badge), `Chat`, `React`, `Share` (green `#23B559` icon), `Host tools` (shield icon, visible only to host), `More` (`...`).
  - **Right Group:** `End` / `Leave` button (`#E02828` red pill/icon).
- **Right Side Panel — Participants (`320px` width):**
  - Header: `Participants (N)` + close `×`.
  - Search input + scrollable list showing `Display Name (Host)` / `(You)`, live mic/camera icons, and hover actions for host (`Mute`, `More` → `Remove`).
  - Footer: `Invite` button + `Mute All` button (host only).

---

## 4. Responsive Behavior (`375×812` Mobile Verification)

- Inspected on `https://zoom.us/join` at `375×812` (`360px` body width):
  - Header compacts to `51.6px` height with Zoom logo on left and `Join`, `Host`, and blue hamburger menu on right.
  - Large desktop `<h1>` (`Join Meeting`) is hidden to preserve above-the-fold space; form starts at `y=70` with `26.66px` horizontal padding (`306.68px` form width).
  - Inputs and buttons retain `40px` height and `12px` border-radius for touch ergonomics.
  - Footer wraps cleanly to two lines.
- **For our implementation:** At `< 768px`, the dashboard collapses its two-column layout into a single vertical stack, and the Meeting Room Participants panel renders as a full-height slide-over drawer while the bottom toolbar groups secondary actions under `More`.

---

## 5. Captured Screenshots (Observed Evidence)

- **Public Join Page — Desktop (`1440×900`):**
  - Initial disabled state: `C:\Users\amanp\.gemini\antigravity\brain\fcb2b688-00e2-4004-9318-f04c6b218e95\browser_sandbox\screenshots\step_10_shot_1.png`
  - Active blue Join button (11-digit ID): `C:\Users\amanp\.gemini\antigravity\brain\fcb2b688-00e2-4004-9318-f04c6b218e95\browser_sandbox\screenshots\step_14_shot_1.png`
- **Public Join Page — Mobile (`375×812`):**
  - `C:\Users\amanp\.gemini\antigravity\brain\fcb2b688-00e2-4004-9318-f04c6b218e95\browser_sandbox\screenshots\step_12_shot_2.png`
- **Zoom Web Client (`https://app.zoom.us/wc`):**
  - Unauthenticated shell: `C:\Users\amanp\.gemini\antigravity\brain\fcb2b688-00e2-4004-9318-f04c6b218e95\browser_sandbox\screenshots\step_16_shot_1.png`
  - Join Meeting modal: `C:\Users\amanp\.gemini\antigravity\brain\fcb2b688-00e2-4004-9318-f04c6b218e95\browser_sandbox\screenshots\step_18_shot_1.png`
- **Zoom Homepage & Sign-In Gate:**
  - Homepage (`https://www.zoom.com/`): `C:\Users\amanp\.gemini\antigravity\brain\fcb2b688-00e2-4004-9318-f04c6b218e95\browser_sandbox\screenshots\step_4_shot_1.png`
  - `Meet ▾` dropdown: `C:\Users\amanp\.gemini\antigravity\brain\fcb2b688-00e2-4004-9318-f04c6b218e95\browser_sandbox\screenshots\step_6_shot_1.png`
  - Sign-In gate (`https://zoom.us/signin#/login`): `C:\Users\amanp\.gemini\antigravity\brain\fcb2b688-00e2-4004-9318-f04c6b218e95\browser_sandbox\screenshots\step_8_shot_1.png`
- **Official Zoom Support In-Meeting UI Diagrams (`https://support.zoom.com/`):**
  - Dynamic Gallery + Bottom Toolbar + View Menu: `C:\Users\amanp\.gemini\antigravity\brain\fcb2b688-00e2-4004-9318-f04c6b218e95\browser_sandbox\screenshots\step_66_shot_3.png`
  - Speaker View: `C:\Users\amanp\.gemini\antigravity\brain\fcb2b688-00e2-4004-9318-f04c6b218e95\browser_sandbox\screenshots\step_66_shot_1.png`
  - Gallery View: `C:\Users\amanp\.gemini\antigravity\brain\fcb2b688-00e2-4004-9318-f04c6b218e95\browser_sandbox\screenshots\step_66_shot_2.png`
  - Host Controls & Participants Documentation: `C:\Users\amanp\.gemini\antigravity\brain\fcb2b688-00e2-4004-9318-f04c6b218e95\browser_sandbox\screenshots\step_39_shot_1.png`, `C:\Users\amanp\.gemini\antigravity\brain\fcb2b688-00e2-4004-9318-f04c6b218e95\browser_sandbox\screenshots\step_43_shot_2.png`
- **Latest Host-Verified Screenshot:**
  - `C:\Users\amanp\.gemini\antigravity\brain\14e604dd-f0da-4302-bc37-0177fa29e79d\browser_evidence\fcb2b688-00e2-4004-9318-f04c6b218e95\final_step_111.png`
