"""Periodic reconciliation of LiveKit rooms against the database (no new tables).

Webhooks are not guaranteed to arrive, and server-side removals can fail. This sweep re-derives
the desired media state from the database and corrects LiveKit:

- Rooms of inactive (ended/expired/cancelled) meetings are deleted. An inactive meeting stays
  eligible until LiveKit has confirmed that its room is gone AND no media token issued for it can
  still be unexpired (``media_room_closed_at`` is then set). A failed deletion leaves it eligible.
- In rooms of active meetings, every LiveKit identity that ``is_media_authorized`` rejects is
  removed by its exact generation-specific identity.

Safety properties:

- Ownership: only rooms whose name equals a VeloMeet ``meeting_code`` are ever requested
  (``ListRoomsRequest(names=[...])``); unrelated rooms in the LiveKit project are never listed,
  changed or deleted. A dedicated LiveKit project is still recommended.
- API errors are never interpreted as empty results: a failed room listing aborts the pass, and a
  failed participant listing skips only that room. Nothing is marked closed on failure.
- Idempotent: every decision is recomputed from the database on each pass, and LiveKit NOT_FOUND
  counts as already done. Duplicate webhooks, overlapping passes or several backend instances
  converge on the same state.
- The interval (``LIVEKIT_RECONCILE_INTERVAL_SECONDS``, default 30 s) is a best-effort target, not
  a security deadline: while the LiveKit API is unreachable nothing is enforced.
"""

import asyncio
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import datetime, timedelta
import logging
import random

from livekit import api
from sqlalchemy import select
from sqlalchemy.orm import Session, sessionmaker

from app.config import Settings
from app.models.meeting import Meeting, utc_now
from app.models.participant import Participant
from app.services import livekit_service
from app.services.livekit_service import (
    call_with_retries,
    delete_livekit_room,
    parse_livekit_identity,
    remove_livekit_identity,
)
from app.services.media_enforcement import ParticipantMediaState, is_media_authorized
from app.services.meeting_service import as_utc, evaluate_meeting_lifecycle

logger = logging.getLogger(__name__)

ROOM_BATCH_SIZE = 100
CLOSE_SAFETY_MARGIN = timedelta(minutes=5)
INACTIVE_STATUSES = ("ended", "expired", "cancelled")
PASS_TIMEOUT_SECONDS = 25.0
MAX_BACKOFF_SECONDS = 300.0


class ReconcileAborted(Exception):
    """Raised when a pass cannot continue safely (e.g. room listing failed)."""


@dataclass
class ReconcileSummary:
    rooms_checked: int = 0
    rooms_deleted: int = 0
    rooms_marked_closed: int = 0
    participants_removed: int = 0
    failures: int = 0

    @property
    def complete(self) -> bool:
        return self.failures == 0


@dataclass(frozen=True)
class _MeetingSnapshot:
    id: str
    code: str
    active: bool
    close_safe: bool


def room_close_is_safe(meeting: Meeting, now: datetime, settings: Settings) -> bool:
    """True once every media token issued while the meeting was active must have expired, so a
    confirmed-absent room cannot be recreated by a retained token."""
    inactive_since = as_utc(meeting.ended_at) or as_utc(meeting.updated_at)
    if inactive_since is None:
        return False
    ttl = timedelta(minutes=max(1, settings.livekit_token_ttl_minutes))
    return now - inactive_since > ttl + CLOSE_SAFETY_MARGIN


def _load_candidates(session_factory: sessionmaker[Session], settings: Settings, now: datetime) -> list[_MeetingSnapshot]:
    with session_factory() as db:
        active = db.scalars(select(Meeting).where(Meeting.status == "active")).all()
        changed = False
        for meeting in active:
            changed = evaluate_meeting_lifecycle(db, meeting, now=now) or changed
        if changed:
            db.commit()
        rows = db.scalars(
            select(Meeting).where(
                (Meeting.status == "active")
                | (Meeting.status.in_(INACTIVE_STATUSES) & Meeting.media_room_closed_at.is_(None))
            )
        ).all()
        return [
            _MeetingSnapshot(
                id=m.id,
                code=m.meeting_code,
                active=m.status == "active",
                close_safe=m.status != "active" and room_close_is_safe(m, now, settings),
            )
            for m in rows
        ]


def _load_states(session_factory: sessionmaker[Session], meeting_id: str) -> dict[str, ParticipantMediaState]:
    with session_factory() as db:
        rows = db.scalars(select(Participant).where(Participant.meeting_id == meeting_id)).all()
        return {p.id: ParticipantMediaState.of(p) for p in rows}


def _load_state(session_factory: sessionmaker[Session], meeting_id: str, participant_id: str) -> ParticipantMediaState | None:
    with session_factory() as db:
        row = db.scalar(
            select(Participant).where(Participant.id == participant_id, Participant.meeting_id == meeting_id)
        )
        return ParticipantMediaState.of(row) if row else None


def mark_room_closed(session_factory: sessionmaker[Session], meeting_id: str, now: datetime) -> None:
    with session_factory() as db:
        meeting = db.scalar(select(Meeting).where(Meeting.id == meeting_id))
        if meeting is not None and meeting.status in INACTIVE_STATUSES:
            meeting.media_room_closed_at = now
            db.commit()


def rearm_room(session_factory: sessionmaker[Session], meeting_id: str) -> None:
    """A room evidently exists again (e.g. room_started webhook): keep the meeting eligible."""
    with session_factory() as db:
        meeting = db.scalar(select(Meeting).where(Meeting.id == meeting_id))
        if meeting is not None and meeting.media_room_closed_at is not None:
            meeting.media_room_closed_at = None
            db.commit()


async def _reconcile_room(
    settings: Settings,
    session_factory: sessionmaker[Session],
    client: livekit_service.LiveKitClient,
    meeting: _MeetingSnapshot,
    now_fn: Callable[[], datetime],
    summary: ReconcileSummary,
) -> None:
    summary.rooms_checked += 1
    try:
        listing = await call_with_retries(
            lambda: client.room.list_participants(api.ListParticipantsRequest(room=meeting.code))
        )
    except Exception as exc:
        if livekit_service.is_not_found(exc):
            return
        summary.failures += 1
        logger.warning("Reconcile: participant listing failed room=%s error=%s", meeting.code, type(exc).__name__)
        return

    states = await asyncio.to_thread(_load_states, session_factory, meeting.id)
    grace = settings.media_reconnect_grace_seconds
    for info in listing.participants:
        participant_id, generation = parse_livekit_identity(info.identity)
        if is_media_authorized(states.get(participant_id), generation, now_fn(), grace):
            continue
        # Re-read just before acting: a WebSocket may have authenticated since the snapshot.
        fresh = await asyncio.to_thread(_load_state, session_factory, meeting.id, participant_id)
        if is_media_authorized(fresh, generation, now_fn(), grace):
            continue
        result = await remove_livekit_identity(settings, meeting.code, info.identity, client=client)
        if result == "removed":
            summary.participants_removed += 1
        elif result == "failed":
            summary.failures += 1


async def reconcile_once(
    settings: Settings,
    session_factory: sessionmaker[Session],
    now_fn: Callable[[], datetime] = utc_now,
) -> ReconcileSummary:
    """Run one reconciliation pass. Raises ReconcileAborted if rooms cannot be listed."""
    summary = ReconcileSummary()
    if not settings.livekit_configured:
        return summary
    now = now_fn()
    candidates = await asyncio.to_thread(_load_candidates, session_factory, settings, now)
    if not candidates:
        return summary

    client = livekit_service.client_factory(settings)
    try:
        for start in range(0, len(candidates), ROOM_BATCH_SIZE):
            batch = candidates[start : start + ROOM_BATCH_SIZE]
            names = [m.code for m in batch]
            try:
                response = await call_with_retries(
                    lambda names=names: client.room.list_rooms(api.ListRoomsRequest(names=names))
                )
            except Exception as exc:
                # Never treat a failed listing as "no rooms": stop the pass, change nothing.
                raise ReconcileAborted(f"list_rooms failed: {type(exc).__name__}") from exc
            existing = {room.name for room in response.rooms}

            for meeting in batch:
                if not meeting.active:
                    if meeting.code in existing:
                        result = await delete_livekit_room(settings, meeting.code, client=client)
                        if result == "failed":
                            summary.failures += 1
                            continue
                        summary.rooms_deleted += 1
                    if meeting.close_safe:
                        await asyncio.to_thread(mark_room_closed, session_factory, meeting.id, now)
                        summary.rooms_marked_closed += 1
                    continue
                if meeting.code in existing:
                    await _reconcile_room(settings, session_factory, client, meeting, now_fn, summary)
    finally:
        await client.aclose()
    return summary


async def run_reconciler(
    settings: Settings,
    session_factory: sessionmaker[Session],
    reconcile: Callable[[Settings, sessionmaker[Session]], Awaitable[ReconcileSummary]] = reconcile_once,
    sleep: Callable[[float], Awaitable[None]] = asyncio.sleep,
) -> None:
    """Run reconciliation passes forever; survives errors, stops only on cancellation."""
    interval = float(max(1, settings.livekit_reconcile_interval_seconds))
    consecutive_failures = 0
    while True:
        try:
            summary = await asyncio.wait_for(reconcile(settings, session_factory), timeout=PASS_TIMEOUT_SECONDS)
            consecutive_failures = 0 if summary.complete else consecutive_failures + 1
            if summary.participants_removed or summary.rooms_deleted or summary.failures:
                logger.info("LiveKit reconcile pass: %s", summary)
        except asyncio.CancelledError:
            raise
        except Exception:
            consecutive_failures += 1
            logger.exception("LiveKit reconcile pass failed (attempt %d)", consecutive_failures)
        delay = interval
        if consecutive_failures:
            delay = min(interval * (2 ** min(consecutive_failures, 5)), MAX_BACKOFF_SECONDS)
        await sleep(delay + random.uniform(0, interval * 0.1))
