"""Issue 4: honest LiveKit results, retries, webhook outcomes and the reconciliation sweep.

All LiveKit behaviour here is simulated with a fake client that mimics livekit-api 2.0.1's
RoomService (list_rooms / list_participants / remove_participant / delete_room). Nothing in this
file talks to LiveKit Cloud.
"""

import asyncio
import base64
from collections.abc import Generator
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
import hashlib
import json
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
from livekit import api
import pytest
from sqlalchemy import select

from app.config import Settings
from app.main import create_app
from app.models.meeting import Meeting
from app.models.participant import Participant
from app.services import livekit_service, media_reconciler
from app.services.livekit_service import livekit_identity
from tests.client_helpers import JoinDefaultsTestClient

LK_KEY = "reconcile-key"
LK_SECRET = "reconcile-livekit-signing-secret-0123456789"


def twirp(code: str, status: int) -> api.TwirpError:
    return api.TwirpError(code, f"simulated {code}", status=status)


@dataclass
class FakeInfo:
    identity: str
    tracks: list = field(default_factory=list)


class FakeRoomService:
    def __init__(self) -> None:
        self.rooms: dict[str, list[FakeInfo]] = {}
        self.errors: dict[str, list[BaseException]] = {}
        self.calls: list[tuple[str, Any]] = []

    def _maybe_fail(self, method: str) -> None:
        queue = self.errors.get(method)
        if queue:
            raise queue.pop(0)

    async def list_rooms(self, req: api.ListRoomsRequest) -> Any:
        self.calls.append(("list_rooms", list(req.names)))
        self._maybe_fail("list_rooms")
        # Real LiveKit returns only existing rooms among the requested names.
        names = list(req.names) or list(self.rooms)
        return api.ListRoomsResponse(rooms=[api.Room(name=n) for n in names if n in self.rooms])

    async def list_participants(self, req: api.ListParticipantsRequest) -> Any:
        self.calls.append(("list_participants", req.room))
        self._maybe_fail("list_participants")
        if req.room not in self.rooms:
            raise twirp("not_found", 404)
        return type("Listing", (), {"participants": list(self.rooms[req.room])})()

    async def remove_participant(self, req: api.RoomParticipantIdentity) -> Any:
        self.calls.append(("remove_participant", (req.room, req.identity)))
        self._maybe_fail("remove_participant")
        members = self.rooms.get(req.room, [])
        if not any(m.identity == req.identity for m in members):
            raise twirp("not_found", 404)
        self.rooms[req.room] = [m for m in members if m.identity != req.identity]
        return None

    async def delete_room(self, req: api.DeleteRoomRequest) -> Any:
        self.calls.append(("delete_room", req.room))
        self._maybe_fail("delete_room")
        if req.room not in self.rooms:
            raise twirp("not_found", 404)
        del self.rooms[req.room]
        return None

    def called(self, method: str) -> list[Any]:
        return [arg for name, arg in self.calls if name == method]


class FakeClient:
    def __init__(self, room: FakeRoomService) -> None:
        self.room = room
        self.closed = 0

    async def aclose(self) -> None:
        self.closed += 1


@pytest.fixture()
def fake_lk(monkeypatch) -> FakeRoomService:
    room = FakeRoomService()
    monkeypatch.setattr(livekit_service, "client_factory", lambda _settings: FakeClient(room))
    monkeypatch.setattr(livekit_service, "RETRY_DELAYS_SECONDS", (0.0, 0.0, 0.0))
    return room


@pytest.fixture()
def lk_settings(tmp_path: Path) -> Settings:
    return Settings(
        database_url=f"sqlite:///{(tmp_path / 'reconcile.db').as_posix()}",
        host_auth_pepper="pepper",
        session_token_secret="reconcile-session-secret-0123456789-abcdef",
        livekit_url="wss://reconcile.livekit.test",
        livekit_api_key=LK_KEY,
        livekit_api_secret=LK_SECRET,
        livekit_reconcile_interval_seconds=0,
    )


@pytest.fixture()
def lk(lk_settings: Settings) -> Generator[TestClient, None, None]:
    with JoinDefaultsTestClient(create_app(lk_settings)) as c:
        c.headers.update({"X-Workspace-Key": "reconcile-workspace-key-0001"})
        yield c


def _meeting(c: TestClient) -> tuple[str, str]:
    created = c.post("/api/v1/meetings", json={"host_display_name": "Host"}).json()
    return created["meeting"]["meeting_code"], created["host_secret"]


def _join(c: TestClient, code: str, sid: str, **extra: Any) -> dict:
    res = c.post(f"/api/v1/meetings/{code}/join", json={"display_name": "G", "client_session_id": sid, **extra})
    assert res.status_code == 200, res.text
    return res.json()


def _sf(c: TestClient):
    return c.app.state.session_local


def _sweep(c: TestClient, settings: Settings, now: datetime | None = None):
    now_fn = (lambda: now) if now else media_reconciler.utc_now
    return asyncio.run(media_reconciler.reconcile_once(settings, _sf(c), now_fn=now_fn))


def _set(c: TestClient, model, row_id: str, **values: Any) -> None:
    with _sf(c)() as db:
        row = db.scalar(select(model).where(model.id == row_id))
        for k, v in values.items():
            setattr(row, k, v)
        db.commit()


# ---------------------------------------------------------------------------
# Sweep: participants
# ---------------------------------------------------------------------------


def test_sweep_removes_only_unauthorized_identities(lk: TestClient, lk_settings: Settings, fake_lk) -> None:
    code, host_secret = _meeting(lk)
    ok = _join(lk, code, "sess-rec-ok-001")
    rejoiner = _join(lk, code, "sess-rec-rj-001")
    _join(lk, code, "sess-rec-rj-001", rejoin_token=rejoiner["rejoin_token"])  # -> generation 2
    removed = _join(lk, code, "sess-rec-rm-001")
    lk.post(f"/api/v1/meetings/{code}/participants/{removed['participant']['id']}/remove",
            headers={"X-Host-Secret": host_secret})
    fake_lk.calls.clear()

    rj = rejoiner["participant"]["id"]
    fake_lk.rooms[code] = [
        FakeInfo(livekit_identity(ok["participant"]["id"], 1)),
        FakeInfo(livekit_identity(rj, 1)),  # stale generation
        FakeInfo(livekit_identity(rj, 2)),  # its legitimate replacement
        FakeInfo(livekit_identity(removed["participant"]["id"], 1)),
        FakeInfo("intruder:1"),
    ]
    summary = _sweep(lk, lk_settings)
    assert summary.complete
    remaining = {m.identity for m in fake_lk.rooms[code]}
    assert remaining == {livekit_identity(ok["participant"]["id"], 1), livekit_identity(rj, 2)}
    assert summary.participants_removed == 3


def test_sweep_enforces_reconnect_grace_deadline(lk: TestClient, lk_settings: Settings, fake_lk) -> None:
    code, _ = _meeting(lk)
    guest = _join(lk, code, "sess-rec-gr-001")
    identity = livekit_identity(guest["participant"]["id"], 1)
    dropped = datetime.now(timezone.utc)
    _set(lk, Participant, guest["participant"]["id"], status="left", disconnected_at=dropped)
    fake_lk.rooms[code] = [FakeInfo(identity)]

    _sweep(lk, lk_settings, now=dropped + timedelta(seconds=100))
    assert [m.identity for m in fake_lk.rooms[code]] == [identity]
    _sweep(lk, lk_settings, now=dropped + timedelta(seconds=121))
    assert fake_lk.rooms[code] == []


def test_unrelated_rooms_are_never_listed_or_deleted(lk: TestClient, lk_settings: Settings, fake_lk) -> None:
    code, _ = _meeting(lk)
    fake_lk.rooms.update({code: [], "1234567890": [FakeInfo("x:1")], "other-app-room": [FakeInfo("y")]})
    _sweep(lk, lk_settings)
    requested = [name for names in fake_lk.called("list_rooms") for name in names]
    assert requested == [code]
    assert fake_lk.called("delete_room") == []
    assert set(fake_lk.rooms) == {code, "1234567890", "other-app-room"}


def test_room_listing_error_aborts_pass_and_changes_nothing(lk: TestClient, lk_settings: Settings, fake_lk) -> None:
    code, host_secret = _meeting(lk)
    guest = _join(lk, code, "sess-rec-err-01")
    lk.post(f"/api/v1/meetings/{code}/end", headers={"X-Host-Secret": host_secret})
    fake_lk.calls.clear()
    fake_lk.rooms[code] = [FakeInfo(livekit_identity(guest["participant"]["id"], 1))]
    fake_lk.errors["list_rooms"] = [twirp("permission_denied", 403)]

    with pytest.raises(media_reconciler.ReconcileAborted):
        _sweep(lk, lk_settings, now=datetime.now(timezone.utc) + timedelta(hours=2))
    assert fake_lk.called("delete_room") == [] and fake_lk.called("remove_participant") == []
    with _sf(lk)() as db:
        assert db.scalar(select(Meeting.media_room_closed_at).where(Meeting.meeting_code == code)) is None


def test_participant_listing_error_skips_only_that_room(lk: TestClient, lk_settings: Settings, fake_lk) -> None:
    code_a, _ = _meeting(lk)
    code_b, _ = _meeting(lk)
    fake_lk.rooms[code_a] = [FakeInfo("ghost-a:1")]
    fake_lk.rooms[code_b] = [FakeInfo("ghost-b:1")]
    fake_lk.errors["list_participants"] = [twirp("permission_denied", 403)]

    summary = _sweep(lk, lk_settings)
    assert summary.failures == 1 and not summary.complete
    assert len([r for r in (code_a, code_b) if fake_lk.rooms[r] == []]) == 1


def test_transient_errors_are_retried_and_permanent_errors_are_not(lk: TestClient, lk_settings: Settings, fake_lk) -> None:
    code, _ = _meeting(lk)
    fake_lk.rooms[code] = [FakeInfo("ghost:1")]
    fake_lk.errors["remove_participant"] = [twirp("unavailable", 503), twirp("internal", 500)]
    assert asyncio.run(livekit_service.remove_livekit_identity(lk_settings, code, "ghost:1")) == "removed"
    assert len(fake_lk.called("remove_participant")) == 3

    fake_lk.calls.clear()
    fake_lk.rooms[code] = [FakeInfo("ghost:1")]
    fake_lk.errors["remove_participant"] = [twirp("permission_denied", 403)]
    assert asyncio.run(livekit_service.remove_livekit_identity(lk_settings, code, "ghost:1")) == "failed"
    assert len(fake_lk.called("remove_participant")) == 1


def test_not_found_is_success_and_exhausted_retries_are_failure(lk_settings: Settings, fake_lk) -> None:
    assert asyncio.run(livekit_service.remove_livekit_identity(lk_settings, "1000000001", "gone:1")) == "not_connected"
    assert asyncio.run(livekit_service.delete_livekit_room(lk_settings, "1000000001")) == "not_found"
    fake_lk.rooms["1000000001"] = []
    fake_lk.errors["delete_room"] = [twirp("unavailable", 503)] * 4
    assert asyncio.run(livekit_service.delete_livekit_room(lk_settings, "1000000001")) == "failed"
    assert "1000000001" in fake_lk.rooms


def test_failed_removal_is_retried_by_the_next_pass(lk: TestClient, lk_settings: Settings, fake_lk) -> None:
    code, _ = _meeting(lk)
    fake_lk.rooms[code] = [FakeInfo("ghost:1")]
    fake_lk.errors["remove_participant"] = [twirp("unavailable", 503)] * 4
    first = _sweep(lk, lk_settings)
    assert first.failures == 1 and fake_lk.rooms[code] == [FakeInfo("ghost:1")]
    second = _sweep(lk, lk_settings)
    assert second.complete and fake_lk.rooms[code] == []


# ---------------------------------------------------------------------------
# Sweep: inactive meetings stay eligible until deletion is confirmed
# ---------------------------------------------------------------------------


def test_inactive_room_is_deleted_and_marked_closed_only_when_safe(lk: TestClient, lk_settings: Settings, fake_lk) -> None:
    code, host_secret = _meeting(lk)
    lk.post(f"/api/v1/meetings/{code}/end", headers={"X-Host-Secret": host_secret})
    fake_lk.rooms[code] = [FakeInfo("late:1")]
    ended = datetime.now(timezone.utc)

    # Shortly after the end: room deleted, but tokens may still be unexpired, so stay eligible.
    soon = _sweep(lk, lk_settings, now=ended + timedelta(minutes=1))
    assert soon.rooms_deleted == 1 and code not in fake_lk.rooms
    with _sf(lk)() as db:
        assert db.scalar(select(Meeting.media_room_closed_at).where(Meeting.meeting_code == code)) is None

    # After token TTL + margin with the room confirmed absent: closed, no longer requested.
    later = ended + timedelta(minutes=lk_settings.livekit_token_ttl_minutes + 6)
    _sweep(lk, lk_settings, now=later)
    with _sf(lk)() as db:
        assert db.scalar(select(Meeting.media_room_closed_at).where(Meeting.meeting_code == code)) is not None
    fake_lk.calls.clear()
    _sweep(lk, lk_settings, now=later)
    assert all(code not in names for names in fake_lk.called("list_rooms"))


def test_failed_deletion_of_an_old_meeting_stays_eligible_indefinitely(lk: TestClient, lk_settings: Settings, fake_lk) -> None:
    code, host_secret = _meeting(lk)
    lk.post(f"/api/v1/meetings/{code}/end", headers={"X-Host-Secret": host_secret})
    fake_lk.rooms[code] = []
    years_later = datetime.now(timezone.utc) + timedelta(days=400)
    fake_lk.errors["delete_room"] = [twirp("unavailable", 503)] * 4

    failed = _sweep(lk, lk_settings, now=years_later)
    assert failed.failures == 1 and code in fake_lk.rooms
    with _sf(lk)() as db:
        assert db.scalar(select(Meeting.media_room_closed_at).where(Meeting.meeting_code == code)) is None
    retried = _sweep(lk, lk_settings, now=years_later)
    assert retried.complete and code not in fake_lk.rooms


# ---------------------------------------------------------------------------
# Background task resilience and shutdown
# ---------------------------------------------------------------------------


def test_reconciler_loop_survives_errors_backs_off_and_stops_on_cancel(lk_settings: Settings) -> None:
    settings = lk_settings.model_copy(update={"livekit_reconcile_interval_seconds": 10})
    outcomes: list[Any] = [RuntimeError("boom"), RuntimeError("boom"), media_reconciler.ReconcileSummary()]
    passes = {"n": 0}
    delays: list[float] = []

    async def _reconcile(_settings, _sf):
        passes["n"] += 1
        outcome = outcomes.pop(0) if outcomes else media_reconciler.ReconcileSummary()
        if isinstance(outcome, Exception):
            raise outcome
        return outcome

    async def _sleep(delay: float) -> None:
        delays.append(delay)
        if len(delays) >= 4:
            raise asyncio.CancelledError

    with pytest.raises(asyncio.CancelledError):
        asyncio.run(media_reconciler.run_reconciler(settings, None, reconcile=_reconcile, sleep=_sleep))
    assert passes["n"] == 4
    assert delays[0] >= 20 and delays[1] >= 40  # exponential backoff after consecutive failures
    assert delays[2] < 12 and delays[3] < 12  # back to the base interval after a clean pass


def test_lifespan_starts_and_cancels_the_reconciler(lk_settings: Settings, monkeypatch) -> None:
    events: list[str] = []

    async def _forever(_settings, _sf):
        events.append("started")
        try:
            await asyncio.Event().wait()
        except asyncio.CancelledError:
            events.append("cancelled")
            raise

    monkeypatch.setattr(media_reconciler, "run_reconciler", _forever)
    settings = lk_settings.model_copy(update={"livekit_reconcile_interval_seconds": 30})
    with TestClient(create_app(settings)) as c:
        assert c.get("/health").status_code == 200
    assert events == ["started", "cancelled"]


def test_reconciler_not_started_without_livekit(client: TestClient, test_app) -> None:
    assert test_app.state.reconciler_task is None


# ---------------------------------------------------------------------------
# Webhook and REST report real outcomes
# ---------------------------------------------------------------------------


def _signed_webhook(c: TestClient, payload: dict):
    body = json.dumps(payload)
    digest = base64.b64encode(hashlib.sha256(body.encode()).digest()).decode()
    token = api.AccessToken(LK_KEY, LK_SECRET).with_sha256(digest).to_jwt()
    return c.post("/api/v1/livekit/webhook", content=body, headers={"Authorization": token})


def test_webhook_reports_failed_enforcement_and_is_idempotent(lk: TestClient, fake_lk) -> None:
    code, _ = _meeting(lk)
    event = {"event": "participant_joined", "room": {"name": code}, "participant": {"identity": "intruder:1"}}
    fake_lk.rooms[code] = [FakeInfo("intruder:1")]
    fake_lk.errors["remove_participant"] = [twirp("unavailable", 503)] * 4
    failed = _signed_webhook(lk, event)
    assert failed.status_code == 502
    assert failed.json() == {"action": "remove_participant", "outcome": "failed"}

    first = _signed_webhook(lk, event)
    duplicate = _signed_webhook(lk, event)
    assert first.json()["outcome"] == "removed"
    assert duplicate.status_code == 200 and duplicate.json()["outcome"] == "not_connected"


def test_webhook_for_inactive_meeting_rearms_reconciliation(lk: TestClient, lk_settings: Settings, fake_lk) -> None:
    code, host_secret = _meeting(lk)
    lk.post(f"/api/v1/meetings/{code}/end", headers={"X-Host-Secret": host_secret})
    with _sf(lk)() as db:
        meeting = db.scalar(select(Meeting).where(Meeting.meeting_code == code))
        meeting.media_room_closed_at = datetime.now(timezone.utc)
        db.commit()
    fake_lk.rooms[code] = []
    fake_lk.errors["delete_room"] = [twirp("unavailable", 503)] * 4
    res = _signed_webhook(lk, {"event": "room_started", "room": {"name": code}})
    assert res.status_code == 502
    with _sf(lk)() as db:
        assert db.scalar(select(Meeting.media_room_closed_at).where(Meeting.meeting_code == code)) is None


def test_rest_removal_reports_media_failure_but_db_removal_holds(lk: TestClient, fake_lk) -> None:
    code, host_secret = _meeting(lk)
    guest = _join(lk, code, "sess-rec-rest-1")
    pid = guest["participant"]["id"]
    fake_lk.rooms[code] = [FakeInfo(livekit_identity(pid, 1))]
    fake_lk.errors["list_participants"] = [twirp("unavailable", 503)] * 4

    res = lk.post(f"/api/v1/meetings/{code}/participants/{pid}/remove", headers={"X-Host-Secret": host_secret})
    assert res.status_code == 200
    assert res.json() == {"removed_participant_id": pid, "media_removal": "failed"}
    with _sf(lk)() as db:
        assert db.scalar(select(Participant.status).where(Participant.id == pid)) == "removed"


def test_rest_removal_removes_every_generation(lk: TestClient, fake_lk) -> None:
    code, host_secret = _meeting(lk)
    guest = _join(lk, code, "sess-rec-rest-2")
    pid = guest["participant"]["id"]
    fake_lk.rooms[code] = [FakeInfo(livekit_identity(pid, 1)), FakeInfo(livekit_identity(pid, 2)), FakeInfo("other:1")]
    res = lk.post(f"/api/v1/meetings/{code}/participants/{pid}/remove", headers={"X-Host-Secret": host_secret})
    assert res.json()["media_removal"] == "removed"
    assert [m.identity for m in fake_lk.rooms[code]] == ["other:1"]
