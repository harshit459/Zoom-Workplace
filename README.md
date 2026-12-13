<div align="center">

# Zoom Workplace Clone

**Full-stack video conferencing with zero-signup guest access, optional cross-device accounts, and real LiveKit WebRTC media.**

[Live App](https://zoom-workplace-iota.vercel.app) · [Backend Health](https://zoom-workplace-production.up.railway.app/health) · [Technical Reference](docs/technical-reference.md)

</div>

---

**Jump to:** [Screenshots](#screenshots) | [Key Features](#key-features) | [Architecture](#architecture) | [Limitations](#limitations) | [Local Setup](#local-setup) | [Running Tests](#running-tests) | [Deployment](#deployment)

---

## Overview

A web-first video conferencing app inspired by Zoom Workplace Web. Unlike UI-only clones that mock video tiles and chat, this project runs real WebRTC media through **LiveKit Cloud**, real-time room synchronization over **FastAPI WebSockets**, server-enforced host permissions, and persistent **SQLite (WAL)** storage.

Anyone can create or join a meeting immediately in **Guest Mode**, or create an optional **Account** to keep their meeting history and host authority across devices.

---

## Screenshots

<table>
  <tr>
    <td width="38%">
      <strong>Home Dashboard</strong><br />
      <img alt="Home Dashboard" src="https://github.com/user-attachments/assets/71bb5b0b-8c91-4af8-9fef-b3b490248a71" />
    </td>
    <td width="38%">
      <strong>Meeting Room</strong><br />
      <img alt="Meeting Room" src="https://github.com/user-attachments/assets/6c07a80c-7fcf-4672-8960-3ab214c0e406" />
    </td>
    <td width="24%">
      <strong>Mobile View</strong><br />
      <img alt="Mobile Meeting Room" src="https://github.com/user-attachments/assets/807caf9a-0931-4c5d-8482-9aab1880ae3e" />
    </td>
  </tr>
</table>

---

## Key Features

- **Instant & Scheduled Meetings:** Create live rooms immediately or schedule future UTC meetings with shareable invite links and a calendar view (`Day` / `Work week` / `Week`).
- **Guest Mode & Optional Accounts:** Guests use browser-scoped `X-Workspace-Key` history and one-time `host_secret` credentials; signed-in users sync meetings across devices via `HttpOnly` session cookies and can explicitly import prior guest meetings into their account.
- **Pre-Join Device Check:** Live camera preview, mic/camera toggles, display name entry, and explicit host vs. guest mode separation.
- **Real-Time Meeting Room:** Gallery (`11 + 1` overflow pagination), Speaker view, Pin/Unpin, screen sharing, device selectors, autoplay audio recovery, and local background blur.
- **Chat & Reactions:** Group chat and isolated private direct messages (even the host cannot read guest-to-guest DMs), host chat permissions, floating reactions, and raise/lower hand controls.
- **Host Controls:** Meeting lock, waiting room admission, mute individual/all, remove participant, media permission toggles (synced with LiveKit), and end meeting for all.
- **Persistent Picture-in-Picture:** Navigating to another page during a call minimizes the active meeting into a draggable PiP window.

---

## Architecture

A modular monolith backend (FastAPI + SQLAlchemy 2.x + SQLite WAL) paired with a Next.js 15 App Router frontend. REST calls go through a same-origin Next.js rewrite proxy (`/api/v1/:path*`) so host-only `HttpOnly` cookies work cleanly on Vercel; WebSockets connect directly using first-frame authentication.

```mermaid
flowchart LR
    subgraph Browser["Browser Client"]
        UI["Next.js 15 + React 19"]
        LKClient["livekit-client (WebRTC)"]
        WSClient["useMeetingSocket (WS)"]
    end

    subgraph Vercel["Vercel"]
        Proxy["Rewrite Proxy\n/api/v1/:path* -> Backend"]
    end

    subgraph Railway["Railway (1 Worker)"]
        API["FastAPI\n(auth, meetings, ws, webhooks)"]
        RM["In-Memory RoomManager"]
        DB[("SQLite WAL\n/data/app.db")]
    end

    subgraph LiveKit["LiveKit Cloud"]
        SFU["SFU Media Rooms"]
    end

    UI -->|"Same-origin REST\nCookie + X-CSRF-Token"| Proxy
    Proxy --> API
    WSClient -->|"Direct wss://\nFirst-frame auth"| API
    API --> RM
    API --> DB
    LKClient <-->|"WebRTC Audio/Video/Share"| SFU
    SFU -->|"Signed Webhooks"| API
```

> Full **database ERD**, **meeting lifecycle**, **auth/security model**, **sequence diagrams**, **REST API reference**, and **WebSocket protocol** live in **[docs/technical-reference.md](docs/technical-reference.md)**.

---

## Limitations

- **Single-worker / no horizontal scaling:** `RoomManager` holds live WebSocket room state in memory inside a single Uvicorn worker, so the backend cannot run multiple replicas without adding a shared pub/sub broker (e.g. Redis).
- **30-minute active meeting cap:** Active meetings automatically end after `DEFAULT_MEETING_MAX_DURATION_MINUTES` (`30` minutes by default).
- **Account lifecycle:** v1 uses account deactivation (`is_active = False`) rather than hard deletion so meetings and chat history are not orphaned. Email verification and password reset are not implemented yet.
- **Browser-scoped guest history:** Clearing browser storage loses access to unclaimed guest `X-Workspace-Key` meeting history.
- **Not yet implemented:** Cloud recording (LiveKit Egress), live captions/transcripts (STT Agent), and AI meeting summaries.
- **Visual-only header items:** `Admin Center`, `Download`, and `Upgrade` are placeholders matching the Zoom Workplace Web layout.

---

## Local Setup

### Prerequisites
- **Python** `3.11+`
- **Node.js** `20+` LTS and `npm`
- **Git**

### 1. Clone the Repository
```bash
git clone https://github.com/harshit459/Zoom-Workplace.git
cd Zoom-Workplace
```

### 2. Backend (FastAPI + SQLite)
```bash
cd backend
python -m venv .venv

# Activate virtual environment:
# macOS / Linux:
source .venv/bin/activate
# Windows (PowerShell):
.venv\Scripts\Activate.ps1

pip install -r requirements.txt
cp .env.example .env
uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

### 3. Frontend (Next.js)
In a second terminal:
```bash
cd frontend
npm install
cp .env.example .env.local
npm run dev
```

Open `http://localhost:3000`.

### Key Environment Variables

**Backend (`backend/.env`):** `DATABASE_URL` (`sqlite:///./app.db`), `ALLOWED_ORIGINS`, `APP_BASE_URL`, `HOST_AUTH_PEPPER`, `SESSION_TOKEN_SECRET`, `DEFAULT_MEETING_MAX_DURATION_MINUTES` (`30`). Live audio/video/screen sharing additionally require `LIVEKIT_URL`, `LIVEKIT_API_KEY`, and `LIVEKIT_API_SECRET`.

**Frontend (`frontend/.env.local`):** `BACKEND_API_URL` (rewrite target, default `http://127.0.0.1:8000`) and `NEXT_PUBLIC_WS_URL` (direct WebSocket URL, default `ws://127.0.0.1:8000`).

See `backend/.env.example` and `frontend/.env.example` for the full list.

---

## Running Tests

No automated CI workflow is configured yet; run checks locally before merging:

**Backend (with `.venv` activated):**
```bash
cd backend
pytest tests -q
```

**Frontend:**
```bash
cd frontend
npm test
npx tsc --noEmit
npm run lint
npm run build
```

---

## Deployment

| Component | Platform | Notes |
| :--- | :--- | :--- |
| **Frontend** | Vercel | Root directory `frontend`; set `BACKEND_API_URL` to the Railway URL and `NEXT_PUBLIC_WS_URL` to `wss://<railway-host>`. |
| **Backend** | Railway | Root build context, `backend/Dockerfile`, **1 replica / 1 Uvicorn worker**, `PORT=8080`, healthcheck `/health`. |
| **Database** | Railway Volume | Mount at `/data` with `DATABASE_URL=sqlite:////data/app.db` (WAL + foreign keys enabled). |
| **Media SFU** | LiveKit Cloud | Configure webhook URL to `https://<railway-host>/api/v1/livekit/webhook`. |

---

<sub>Original Zoom Workplace-inspired project — no trademarked logos or affiliation claimed.</sub>
