# VeloMeet Workplace — Zoom-Inspired Video Conferencing Platform

A full-stack, Zoom-inspired video conferencing web application built with **Next.js (App Router, TypeScript)**, **Python FastAPI**, **SQLAlchemy 2.x + SQLite**, **FastAPI WebSockets**, and **LiveKit Cloud**.

---

## 1. Project Overview

VeloMeet Workplace replicates the core layout, visual language, and meeting workflows of the Zoom Workplace web application without using Zoom's trademarked logo or claiming affiliation. It supports instant meetings, scheduled meetings, shareable invitation links, pre-join camera/microphone setup, real-time participant synchronization, server-enforced host controls, and LiveKit SFU media integration.

---

## 2. Architecture Summary

- **Modular Monolith Backend (FastAPI):** Exposes typed REST endpoints (`/api/v1/meetings/...`) for meeting management and host controls, plus WebSockets (`/ws/meetings/{meeting_code}`) for real-time room state, presence, and heartbeats.
- **Database (SQLite + WAL):** Two-table schema (`meetings` and `participants`) with strict `CHECK` and `UNIQUE` constraints, WAL mode (`PRAGMA journal_mode=WAL`), and foreign-key enforcement.
- **Zero-Trust Host & Workspace Authorization:** Creating or scheduling a meeting issues a cryptographic `host_secret` (only its SHA-256 hash is stored in SQLite). Host actions are verified server-side via `X-Host-Secret` or `Authorization: Bearer <participant_token>`. Dashboard listing and meeting creation/scheduling are scoped to a browser-generated `X-Workspace-Key` (stored hashed as `owner_workspace_hash`), preventing global meeting-list disclosure without requiring user accounts.
- **Media Layer (LiveKit Cloud):** FastAPI mints short-lived participant JWTs (`room_admin=False`) when `LIVEKIT_*` credentials are configured. When unconfigured, the app degrades gracefully to WebSocket-only presence and avatar tiles.

---

## 3. Technology Stack

- **Frontend:** Next.js 15 (App Router), React 19, TypeScript (`strict: true`), Tailwind CSS 4, Lucide React, `livekit-client`, Vitest + React Testing Library
- **Backend:** Python 3.12+ / 3.14, FastAPI, SQLAlchemy 2.x, Pydantic v2, `livekit-api`, Uvicorn, Pytest
- **Database:** SQLite (persisted on a Railway `/data` volume in production)
- **Deployment:** Vercel (Frontend) + Railway (Backend + Persistent Volume) + LiveKit Cloud (SFU)

---

## 4. Features

- **Home Dashboard:** 2×2 Zoom-style action grid (**New Meeting**, **Join**, **Schedule**, **Share Screen**), live tabular clock & date card, and Upcoming/Recent meetings feed with loading, empty, and error states.
- **Schedule Meeting:** Topic, description, local date/time (converted to UTC), duration (`15–480` min), and host cancellation (`cancelled` lifecycle state).
- **Join & Pre-Join:** Lookup by 10-digit Meeting ID or invitation link, validation for `ended`/`expired`/`cancelled`/`not-started` states, required display name, live camera preview, and mic/camera preferences.
- **Dark-Mode Meeting Room:** Gallery and Speaker views, active speaker highlight (`#23B559`), collapsible Participants panel, remote microphone audio playback with browser autoplay recovery (`Enable Audio`), screen sharing, and host controls (`Mute`, `Mute All`, `Remove Participant`, `End Meeting for All`).
- **Automatic Reconnection:** Exponential backoff WebSocket reconnection with REST `/join` token refresh and `client_session_id` deduplication.

---

## 5. Project Structure

```text
/
├── AGENTS.md                        # Persistent coding standards & UI tokens
├── .dockerignore                    # Root Docker build-context exclusions
├── docs/                            # Architecture, DB, API, and implementation plans
├── backend/
│   ├── Dockerfile                   # Production single-worker Uvicorn container (root context)
│   ├── requirements.txt
│   ├── .env.example
│   ├── app/
│   │   ├── main.py                  # FastAPI app factory & lifespan
│   │   ├── config.py                # Pydantic Settings
│   │   ├── database.py              # SQLite WAL engine & session factory
│   │   ├── models/                  # Meeting & Participant ORM models
│   │   ├── schemas/                 # Pydantic v2 schemas
│   │   ├── services/                # meeting_service, host_service, livekit_service
│   │   ├── realtime/                # Application-scoped RoomManager
│   │   └── routers/                 # REST & WebSocket route handlers
│   └── tests/                       # Pytest unit & integration tests
└── frontend/
    ├── next.config.ts
    ├── vitest.config.ts
    ├── .env.example
    └── src/
        ├── app/                     # Next.js App Router pages (/, /meetings, /schedule, /join, /room)
        ├── components/              # UI primitives, layout shell, dashboard, meeting-room
        ├── hooks/                   # useMeetingSocket, useLiveKitRoom
        ├── lib/                     # api.ts, storage.ts, formatters.ts
        ├── types/                   # TypeScript contracts
        └── __tests__/               # Vitest frontend unit tests
```

---

## 6. Local Setup Instructions

### 7. Backend Setup
```bash
cd backend
python -m venv .venv
# Windows: .venv\Scripts\activate
# macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
uvicorn app.main:app --host 127.0.0.1 --port 8000 --reload
```

### 8. Frontend Setup
```bash
cd frontend
npm install
cp .env.example .env.local
npm run dev
```
Open `http://localhost:3000`.

---

## 9. Environment Configuration

### Backend (`backend/.env.example`)
```env
DATABASE_URL=sqlite:///./app.db
ALLOWED_ORIGINS=http://localhost:3000
APP_BASE_URL=http://localhost:3000
HOST_AUTH_PEPPER=

# Optional for local dev; required for live audio/video/screen sharing
LIVEKIT_URL=
LIVEKIT_API_KEY=
LIVEKIT_API_SECRET=
```

### Frontend (`frontend/.env.example`)
```env
NEXT_PUBLIC_API_URL=http://127.0.0.1:8000
NEXT_PUBLIC_WS_URL=ws://127.0.0.1:8000
```
> **Security Note:** Never place `LIVEKIT_API_SECRET` or `HOST_AUTH_PEPPER` in any `NEXT_PUBLIC_*` variable.

---

## 10. Running Tests

### Backend (`pytest`)
```bash
cd backend
python -m pytest -v
```

### Frontend (`vitest`, `eslint`, `tsc`, `next build`)
```bash
cd frontend
npm test
npm run lint
npx tsc --noEmit
npm run build
```

---

## 11. Deployment Instructions (Railway + Vercel)

### Backend on Railway
*(Note: Legacy `railway.toml` Config-as-Code is deprecated for new Railway services; configure the service directly in the Railway Dashboard using the root build context and [backend/Dockerfile](backend/Dockerfile).)*

1. Create a new Railway service connected to this repository.
2. In **Settings → Build**:
   - **Root Directory:** `/` (repository root)
   - **Builder:** `Dockerfile`
   - **Dockerfile Path:** `backend/Dockerfile`
3. In **Settings → Deploy**:
   - **Healthcheck Path:** `/health`
   - **Start Command:** Inherited from `backend/Dockerfile` (`uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000} --workers 1`)
4. **Mount a Persistent Volume** at `/data` (critical: without a mounted volume, SQLite data is lost on redeploy).
5. Set Railway environment variables:
   - `DATABASE_URL=sqlite:////data/app.db`
   - `ALLOWED_ORIGINS=https://<your-vercel-domain>.vercel.app`
   - `APP_BASE_URL=https://<your-vercel-domain>.vercel.app`
   - `HOST_AUTH_PEPPER=<random-32-byte-secret>`
   - `LIVEKIT_URL=wss://<your-project>.livekit.cloud`
   - `LIVEKIT_API_KEY=<your-livekit-api-key>`
   - `LIVEKIT_API_SECRET=<your-livekit-api-secret>`
6. **Persistence & Backup Assumptions:** The container runs Uvicorn with `--workers 1` so both SQLite WAL writes (`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;`) and the in-memory WebSocket `RoomManager` share a single process. For production backups, schedule periodic snapshots of `/data/app.db` (using SQLite `.backup` or Railway volume snapshots).

### Frontend on Vercel
1. Import the repository in Vercel and set the **Root Directory** to `frontend`.
2. Set Vercel environment variables:
   - `NEXT_PUBLIC_API_URL=https://<your-railway-domain>.up.railway.app`
   - `NEXT_PUBLIC_WS_URL=wss://<your-railway-domain>.up.railway.app`
3. Deploy and verify `GET https://<your-railway-domain>.up.railway.app/health` returns `{"status":"ok","database":"connected"}`.

---

## 12. Known Limitations

- **LiveKit Cloud Required for Real Media:** Actual browser-to-browser audio, video, and screen sharing require a configured LiveKit Cloud project (`LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`). Without LiveKit credentials, the app operates in WebSocket-only mode (`Media Service Unavailable`).
- **No User Accounts & Browser-Scoped Workspace History:** Per assignment scope, authentication is omitted. Meeting lists on the dashboard are scoped to the browser's `X-Workspace-Key` stored in `localStorage` (`zoom_clone_workspace_key`), and `client_session_id` (per-tab `sessionStorage`) prevents duplicate tiles. Clearing browser storage loses access to that workspace's dashboard history and stored `host_secret`s, though existing invitation links remain valid.
- **Single-Worker WebSocket Scaling:** `RoomManager` stores active WebSocket connections in process memory, requiring `--workers 1` on Railway (sufficient for single-instance deployment; multi-instance scaling would require Redis pub/sub).
