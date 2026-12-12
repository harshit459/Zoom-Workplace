# AGENTS.md — Project Instructions & Coding Standards

This file defines persistent engineering standards, architectural boundaries, and UI/UX rules for this repository. All contributors and AI agents must follow these rules across every milestone.

---

## 1. Project Overview

We are building a **Zoom-inspired video conferencing web application** with **exact visual and functional fidelity to the Zoom web/workplace interface** (without copying Zoom's trademarked logo or claiming affiliation).

- **Frontend:** Next.js (App Router, TypeScript), Tailwind CSS, shadcn/ui (strictly customized to match Zoom's exact design tokens—never left in default shadcn styling).
- **Backend:** Python FastAPI, SQLAlchemy 2.x ORM, Pydantic v2 validation.
- **Database:** SQLite (persisted via a mounted Railway volume in production).
- **Real-time & Media:** FastAPI WebSockets for authoritative room state, participant presence, and host controls; LiveKit Cloud (SFU) for real-time audio/video/screen-sharing.
- **Deployment:** Frontend on Vercel; Backend + SQLite volume on Railway.

---

## 2. Core Architectural Rules

1. **Modular Monolith:** Keep the backend in a single FastAPI service organized by domain (`meetings`, `participants`, `realtime`, `media`, `core`). Do not split into microservices.
2. **Clean Frontend/Backend Separation:** The Next.js frontend communicates with FastAPI exclusively via typed REST endpoints (`/api/v1/...`) and WebSockets (`/ws/meetings/{meeting_code}`). Never import backend code or access SQLite directly from Next.js.
3. **Zero Trust for Host Permissions:**
   - Never trust `is_host` or `role` flags sent from the frontend.
   - Host authority is established via a cryptographically random `host_secret` issued by the backend when a meeting is created/scheduled, stored in client `localStorage` scoped by `meeting_code` (`host_secret_{meeting_code}`), and verified server-side on every privileged REST/WebSocket action (`mute_all`, `remove_participant`, `end_meeting`, `cancel_meeting`).
4. **No Secrets in Frontend:** LiveKit API Key/Secret and signing secrets live strictly in backend environment variables. The frontend only receives short-lived participant LiveKit JWTs from the backend.
5. **Handle Lifecycle & Edge Cases:** Always validate meeting existence, status (`scheduled`, `active`, `ended`, `expired`, `cancelled`), and participant state before issuing join tokens or opening WebSocket sessions.
6. **Avoid Overengineering:** Prefer simple, explicit, well-typed modules over abstract factories, generic repository layers, or speculative features.

---

## 3. Exact Zoom UI/UX Replica Rules (Non-Negotiable)

- **Reference-First Design:** Every screen, dialog, toolbar, and state must replicate the actual Zoom Web / Workplace client.
- **Brand Safety:** Replicate Zoom's layout, typography, spacing, colors, icons, and interaction patterns, but use a neutral original app name/icon (e.g., **VeloMeet** or **MeetSpace**) rather than Zoom's trademarked logo.
- **Strict Color Palette (No Custom Themes):**
  - Primary Zoom Blue: `#0E72ED` (primary CTAs, active nav, focus rings), Hover/Bright Blue: `#2D8CFF`
  - New Meeting Orange: `#FF742E` (signature Zoom "New Meeting" tile)
  - Light Surface (Dashboard): `#FFFFFF` (main), `#F7F8FA` / `#F2F4F7` (sidebar/cards), `#E5E7EB` (1px borders), `#222230` / `#131619` (primary text), `#6E7680` (secondary text)
  - Dark Surface (Meeting Room): `#131619` / `#181A1F` (canvas), `#22252A` (video tile surface), `#1C1F24` (bottom toolbar), `#2D3138` (hover pill), `#E02828` (End/Leave button & muted mic badge), `#23B559` (Share Screen green accent)
- **No Unapproved Aesthetics:** Do not use gradients, glassmorphism, neon accents, or generic shadcn card layouts. Use crisp 1px borders, subtle shadows, Zoom's exact button radii (`8px`–`10px` on dashboard, `12px`–`16px` on action tiles, `8px` on toolbar controls), and Zoom's exact control groupings.

---

## 4. Directory Structure Conventions

```text
/
├── AGENTS.md
├── docs/
│   ├── architecture.md
│   ├── database-design.md
│   ├── api-contract.md
│   └── implementation-plan.md
├── backend/
│   ├── app/
│   │   ├── main.py              # FastAPI app, CORS, lifespan, routers
│   │   ├── config.py            # Pydantic Settings (env vars)
│   │   ├── database.py          # SQLAlchemy engine, SQLite PRAGMAs, SessionLocal
│   │   ├── models/              # SQLAlchemy ORM models
│   │   ├── schemas/             # Pydantic v2 request/response schemas
│   │   ├── routers/             # REST & WebSocket route handlers
│   │   ├── services/            # Business logic (meetings, host auth, livekit)
│   │   └── realtime/            # WebSocket connection manager & room state
│   ├── tests/                   # Pytest unit & integration tests
│   ├── requirements.txt
│   └── .env.example
└── frontend/
    ├── src/
    │   ├── app/                 # Next.js App Router pages
    │   ├── components/
    │   │   ├── ui/              # Customized shadcn/ui primitives
    │   │   ├── dashboard/       # Zoom Home / Meetings / Schedule / Join UI
    │   │   └── meeting/         # Zoom Meeting Room (tiles, toolbar, panels)
    │   ├── hooks/               # WebSocket, LiveKit, media device hooks
    │   ├── lib/                 # API client, formatters, storage helpers
    │   └── types/               # Shared TypeScript interfaces
    ├── package.json
    └── .env.example
```

---

## 5. Coding & Testing Standards

### Backend (Python / FastAPI)
- Use Python 3.11+ type hints everywhere.
- Use Pydantic v2 `BaseModel` with `ConfigDict(from_attributes=True)` and explicit field validators.
- Store all timestamps in UTC (`datetime.now(timezone.utc)`) and serialize as ISO-8601 strings with `Z`.
- Never return raw SQLAlchemy models or internal secrets (`host_secret_hash`) from endpoints.
- Write `pytest` tests for every endpoint, host authorization check, edge case (expired/ended/cancelled/invalid meetings), and WebSocket broadcast flow.

### Frontend (Next.js / TypeScript)
- Strict TypeScript (`strict: true`); no `any` unless wrapping untyped third-party events.
- Keep API calls centralized in `src/lib/api.ts` with typed error handling.
- Implement explicit **Loading**, **Empty**, and **Error** states for every data-fetching view.
- Verify responsive behavior at desktop (`1440px`), laptop (`1024px`), and mobile (`375px`) viewports.

### Workflow Rules
- Work **milestone by milestone** as defined in `docs/implementation-plan.md`.
- Test every milestone before marking it complete.
- Never claim a feature works without running and observing the test/verification output.
