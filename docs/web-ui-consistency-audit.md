# Zoom Workplace — Web-Only UI/UX Consistency Audit

This document audits the current frontend against the **exclusive design reference**: **Zoom Workplace Web (`https://app.zoom.us/wc`)**. Desktop-app window chrome and independently invented patterns are identified and replaced with consistent browser-native web patterns.

---

## 1. Reference Evidence Scope

Prior authenticated browser inspections covered:
- `https://app.zoom.us/wc/home` (Home dashboard, live clock, horizontal action tiles, Today meetings card)
- `https://app.zoom.us/wc/calendar` (Calendar sidebar, mini month picker, `Day` / `Work week` / `Week` switcher, hourly grid, in-app schedule modal)
- `https://zoom.us/meeting/schedule` (Web scheduling form)
- Live `#webclient` meeting room (dark canvas, bottom toolbar, Chat, Participants, Reactions, Raise Hand, Host tools)

*(Screenshots from prior inspections are stored under the conversation's `browser_evidence/` artifact directory.)*

---

## 2. Screen-by-Screen Comparison & Corrections

| Screen / Component | Previous Implementation | Desktop-App / Inconsistent Pattern | Zoom Web Target & Correction |
| :--- | :--- | :--- | :--- |
| **Join Modal** (`JoinModal.tsx`) | Fake OS window header (`Z` badge + `Zoom Workplace` + `×`) above `Join meeting` heading. | Desktop client window title bar inside a browser modal. | Standard web modal dialog header (`Join meeting` + right-aligned `×` close), clean inputs, checkboxes (`Don't connect to audio`, `Turn off my video`), `Cancel` / `Join` footer. |
| **Zoom Meeting Ready Dialog** (`app/page.tsx`) | Fake OS window header (`Z` badge + `Zoom Workplace` + `×`). | Desktop client window title bar. | Standard web modal header (`Zoom Meeting Ready` + `×` close) with structured Meeting ID / Invite Link copy rows and `Close` / `Start Meeting` footer. |
| **Meeting Ended / State Screen** (`MeetingStateScreen.tsx`) | Fake OS window header (`Z` badge + `Zoom Workplace` + `×`) with framed card. | Desktop client popup window chrome. | Clean full-viewport web confirmation view with centered card, status icon, concise Zoom Web message (`This meeting has been ended by host`), and `OK` / `Rejoin Meeting` buttons. |
| **Pre-Join Screen** (`app/join/[identifier]/page.tsx`) | Detached modal card with fake `Z` window header + `×` close button, no web app shell. | Desktop pre-join popup window. | Web-native `AppShell` layout with clean meeting title bar, 16:9 dark camera preview, centered `Audio \| Video` toggle pill, `Backgrounds` button, device selects, Display Name input, and `Start` / `Join` CTA. |
| **Schedule Modal** (`ScheduleModal.tsx`) | Fake `Z` badge in modal header. | Minor desktop chrome bleed. | Standard clean web modal header (`Schedule Meeting` + `×` close). |
| **Gallery View** (`VideoGrid.tsx`) | Paginated at 9 tiles/page (desktop) / 4 tiles/page (mobile) with `1 / N` page arrows. | Did not match the **11 + 1 overflow** specification. | Max **11 actual participant tiles** on the first gallery page + **1 overflow tile** in slot 12 showing **`+N` / `more participants`** when total > 11. Clicking the overflow tile opens `ParticipantsPanel`. Current user (`selfId`) always kept visible inside the 11 shown tiles. `4×3` grid on desktop/laptop (`1440×900`, `1024×768`) and responsive 2-col layout on mobile (`375×812`). |
| **Home Dashboard** (`app/page.tsx`) | Centered live clock, single horizontal row of action tiles (`New meeting`, `Join`, `Schedule`, `Share screen`), `Today` meetings card. | Matches Zoom Workplace Web closely. | Preserved as-is. |
| **Calendar** (`app/calendar/page.tsx`) | Left sidebar (Add meeting, mini month calendar, `Show instant meetings`), `Today`, `< >`, `Day` / `Work week` / `Week`, hourly grid. | Matches Zoom Workplace Web closely. | Preserved as-is. |
| **Meeting Room Toolbar / Chat / Participants** | Dark `#131619` canvas, `#1C1F24` toolbar, `To: Meeting Group Chat` dropdown, `Who can see your messages?`, host `...` menu, `Chat ^`, `Participants ^`, `Share ^`, `Host tools`, `More`, floating `Lower hand` pill, top-left `✋` badge, left-side floating emojis. | Consistent with Zoom Web client. | Preserved as-is. |

---

## 3. Gallery 11 + 1 Rule Verification Matrix

| Displayed Participants | Actual Tiles | Overflow Tile (Slot 12) |
| :---: | :---: | :--- |
| 1–11 | All 1–11 | None |
| 12 | 11 | `+1` / `more participant` |
| 15 | 11 | `+4` / `more participants` |
| 25 | 11 | `+14` / `more participants` |
| 50 | 11 | `+39` / `more participants` |

---

## 4. Remaining Intentional Differences from Zoom Workplace Web

- **Guest-only product:** No user accounts, login/logout, SSO, Contacts, or Admin Center.
- **Excluded enterprise/cloud services:** No Zoom AI, Cloud Recording (LiveKit Egress), Live Captions (STT), Whiteboards, Docs, Breakout Rooms, Recurring Meetings, or External Calendar Sync.
- **Video background effects:** Uses a Canvas approximation rather than ML person segmentation.
