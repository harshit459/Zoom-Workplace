"""Issue 2: generation-based LiveKit media authorization lifecycle."""

from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient
import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import Settings
from app.models.participant import Participant
from app.services.livekit_service import livekit_identity, parse_livekit_identity
from app.services.media_enforcement import (
    ParticipantMediaState,
    decide_enforcement_action,
    is_media_authorized,
)
from tests.ws_helpers import ws_connect

NOW = datetime(2026, 12, 12, 12, 0, 0, tzinfo=timezone.utc)
GRACE = 120


def _state(status: str = "joined", gen: int = 3, disconnected: datetime | None = None) -> ParticipantMediaState:
    return ParticipantMediaState(status=status, session_generation=gen, disconnected_at=disconnected)


# ---------------------------------------------------------------------------
# Pure policy
# ---------------------------------------------------------------------------


def test_connected_participant_with_current_generation_is_authorized() -> None:
    assert is_media_authorized(_state(), 3, NOW, GRACE)


def test_existing_connection_survives_a_short_websocket_outage_only() -> None:
    outage = _state("left", disconnected=NOW - timedelta(seconds=119))
    assert is_media_authorized(outage, 3, NOW, GRACE)
    assert is_media_authorized(_state("left", disconnected=NOW - timedelta(seconds=120)), 3, NOW, GRACE)
    expired = _state("left", disconnected=NOW - timedelta(seconds=121))
    assert not is_media_authorized(expired, 3, NOW, GRACE)


def test_old_generation_is_never_authorized() -> None:
    for state in (_state(), _state("left", disconnected=NOW)):
        assert not is_media_authorized(state, 2, NOW, GRACE)
        assert not is_media_authorized(state, None, NOW, GRACE)


def test_intentional_leave_and_removal_revoke_immediately() -> None:
    assert not is_media_authorized(_state("left", disconnected=None), 3, NOW, GRACE)
    assert not is_media_authorized(_state("removed"), 3, NOW, GRACE)
    assert not is_media_authorized(None, 3, NOW, GRACE)


def test_identity_format_round_trips_and_rejects_malformed_suffixes() -> None:
    assert parse_livekit_identity(livekit_identity("abc-123", 7)) == ("abc-123", 7)
    assert parse_livekit_identity("legacy-id") == ("legacy-id", 0)
    assert parse_livekit_identity("abc:x1")[1] is None
    assert parse_livekit_identity(":5")[1] is None


# ---------------------------------------------------------------------------
# Lifecycle through the real REST / WebSocket flows
# ---------------------------------------------------------------------------


def _meeting(client: TestClient) -> tuple[str, str]:
    created = client.post("/api/v1/meetings", json={"host_display_name": "Host"}).json()
    return created["meeting"]["meeting_code"], created["host_secret"]


def _join(client: TestClient, code: str, sid: str, **extra) -> dict:
    res = client.post(f"/api/v1/meetings/{code}/join", json={"display_name": "G", "client_session_id": sid, **extra})
    assert res.status_code == 200, res.text
    return res.json()


def _row(db: Session, pid: str) -> Participant:
    db.expire_all()
    row = db.scalar(select(Participant).where(Participant.id == pid))
    assert row is not None
    return row


def _decide(db: Session, settings: Settings, code: str, identity: str, now: datetime | None = None) -> str:
    db.expire_all()  # each webhook request uses a fresh session; mirror that here
    return decide_enforcement_action(db, "participant_joined", code, identity, settings, now=now)


def test_join_grants_pending_authorization_that_expires_without_a_websocket(
    client: TestClient, db_session: Session, test_settings: Settings
) -> None:
    code, _ = _meeting(client)
    guest = _join(client, code, "sess-media-0001")
    pid = guest["participant"]["id"]
    row = _row(db_session, pid)
    assert row.session_generation == 1 and row.disconnected_at is not None

    identity = livekit_identity(pid, 1)
    assert _decide(db_session, test_settings, code, identity) == "none"
    later = row.disconnected_at.replace(tzinfo=timezone.utc) + timedelta(seconds=GRACE + 1)
    assert _decide(db_session, test_settings, code, identity, now=later) == "remove_participant"


def test_websocket_connect_clears_deadline_and_drop_starts_grace(
    client: TestClient, db_session: Session, test_settings: Settings
) -> None:
    code, _ = _meeting(client)
    guest = _join(client, code, "sess-media-0002")
    pid = guest["participant"]["id"]
    identity = livekit_identity(pid, 1)

    with ws_connect(client, code, guest["participant_token"]) as ws:
        ws.receive_json()  # room_state
        assert _row(db_session, pid).disconnected_at is None
        far_future = datetime.now(timezone.utc) + timedelta(minutes=20)
        assert _decide(db_session, test_settings, code, identity, now=far_future) == "none"

    # Unexpected drop: status left, grace period starts; the old connection is bounded by it.
    row = _row(db_session, pid)
    assert row.status == "left" and row.disconnected_at is not None
    dropped_at = row.disconnected_at.replace(tzinfo=timezone.utc)
    assert _decide(db_session, test_settings, code, identity, now=dropped_at + timedelta(seconds=60)) == "none"
    assert _decide(db_session, test_settings, code, identity,
                   now=dropped_at + timedelta(seconds=GRACE + 1)) == "remove_participant"


def test_intentional_leave_revokes_media_immediately(
    client: TestClient, db_session: Session, test_settings: Settings
) -> None:
    code, _ = _meeting(client)
    guest = _join(client, code, "sess-media-0003")
    pid = guest["participant"]["id"]
    with ws_connect(client, code, guest["participant_token"]) as ws:
        ws.receive_json()
        ws.send_json({"type": "leave_meeting", "payload": {}})
    row = _row(db_session, pid)
    assert row.status == "left" and row.disconnected_at is None and row.participant_token_hash is None
    assert _decide(db_session, test_settings, code, livekit_identity(pid, 1)) == "remove_participant"


def test_reauthorized_rejoin_invalidates_previous_generation_only(
    client: TestClient, db_session: Session, test_settings: Settings
) -> None:
    code, _ = _meeting(client)
    guest = _join(client, code, "sess-media-0004")
    pid = guest["participant"]["id"]
    rejoined = _join(client, code, "sess-media-0004", rejoin_token=guest["rejoin_token"])
    assert rejoined["participant"]["id"] == pid
    assert _row(db_session, pid).session_generation == 2
    assert _decide(db_session, test_settings, code, livekit_identity(pid, 1)) == "remove_participant"
    assert _decide(db_session, test_settings, code, livekit_identity(pid, 2)) == "none"


def test_removed_participant_and_legacy_identity(
    client: TestClient, db_session: Session, test_settings: Settings
) -> None:
    code, host_secret = _meeting(client)
    guest = _join(client, code, "sess-media-0005")
    pid = guest["participant"]["id"]

    # Legacy (pre-generation) identity matches only rows still at generation 0 (migrated rows).
    assert _decide(db_session, test_settings, code, pid) == "remove_participant"
    row = _row(db_session, pid)
    row.session_generation = 0
    db_session.commit()
    assert _decide(db_session, test_settings, code, pid) == "none"

    res = client.post(f"/api/v1/meetings/{code}/participants/{pid}/remove", headers={"X-Host-Secret": host_secret})
    assert res.status_code == 200
    assert _decide(db_session, test_settings, code, pid) == "remove_participant"


def test_policy_never_writes_authorization_state(
    client: TestClient, db_session: Session, test_settings: Settings
) -> None:
    code, _ = _meeting(client)
    guest = _join(client, code, "sess-media-0006")
    pid = guest["participant"]["id"]
    before = _row(db_session, pid)
    snapshot = (before.status, before.session_generation, before.disconnected_at, before.participant_token_hash)
    for identity in (livekit_identity(pid, 1), livekit_identity(pid, 0), livekit_identity(pid, 9)):
        _decide(db_session, test_settings, code, identity)
    after = _row(db_session, pid)
    assert (after.status, after.session_generation, after.disconnected_at, after.participant_token_hash) == snapshot


def test_ended_meeting_room_is_deleted_and_unowned_rooms_are_ignored(
    client: TestClient, db_session: Session, test_settings: Settings
) -> None:
    code, host_secret = _meeting(client)
    guest = _join(client, code, "sess-media-0007")
    assert client.post(f"/api/v1/meetings/{code}/end", headers={"X-Host-Secret": host_secret}).status_code == 200
    identity = livekit_identity(guest["participant"]["id"], 1)
    assert _decide(db_session, test_settings, code, identity) == "delete_room"
    # A 10-digit room name that is not a VeloMeet meeting is never touched.
    assert decide_enforcement_action(db_session, "room_started", "1234567890", None, test_settings) == "none"
    assert _decide(db_session, test_settings, "other-app-room", "someone") == "none"


@pytest.mark.parametrize("event", ["participant_left", "track_unpublished", "egress_started"])
def test_irrelevant_events_take_no_action(client: TestClient, db_session: Session, test_settings: Settings, event: str) -> None:
    code, _ = _meeting(client)
    assert decide_enforcement_action(db_session, event, code, "x:1", test_settings) == "none"
