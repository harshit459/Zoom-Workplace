"""Milestone 1 automated tests: health, instant/scheduled meetings, lookup, join, lifecycle, and host auth."""

from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi.testclient import TestClient

from tests.client_helpers import JoinDefaultsTestClient
import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.meeting import Meeting
from app.models.participant import Participant


def test_health_endpoint(client: TestClient) -> None:
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json() == {
        "status": "ok",
        "database": "connected",
        "livekit_configured": False,
    }


def test_create_instant_meeting_and_secret_not_exposed(
    client: TestClient, db_session: Session
) -> None:
    res = client.post(
        "/api/v1/meetings",
        json={"title": "Team Sync", "host_display_name": "Guest Host"},
    )
    assert res.status_code == 201
    data = res.json()
    assert len(data["host_secret"]) >= 20
    meeting = data["meeting"]
    assert len(meeting["meeting_code"]) == 10
    assert meeting["meeting_code"].isdigit()
    assert meeting["status"] == "active"
    assert meeting["meeting_type"] == "instant"
    assert meeting["invite_url"].endswith(f"/join/{meeting['invite_token']}")
    assert "host_secret_hash" not in meeting

    # Verify DB stores hash, not plaintext
    db_row = db_session.scalar(select(Meeting).where(Meeting.id == meeting["id"]))
    assert db_row is not None
    assert db_row.host_secret_hash != data["host_secret"]

    # Subsequent GET /meetings does not expose host_secret or host_secret_hash
    list_res = client.get("/api/v1/meetings")
    assert list_res.status_code == 200
    recent = list_res.json()["recent"]
    assert len(recent) == 1
    assert "host_secret" not in recent[0]
    assert "host_secret_hash" not in recent[0]


def test_schedule_meeting_validation_and_persistence(client: TestClient) -> None:
    # Past start time -> 400 VALIDATION_ERROR
    past = (datetime.now(timezone.utc) - timedelta(hours=1)).isoformat()
    bad_res = client.post(
        "/api/v1/meetings/schedule",
        json={
            "title": "Past Meeting",
            "host_display_name": "Guest Host",
            "scheduled_start_at": past,
            "duration_minutes": 30,
        },
    )
    assert bad_res.status_code == 400
    assert bad_res.json()["detail"]["code"] == "VALIDATION_ERROR"

    # Invalid duration -> 400 VALIDATION_ERROR
    future = (datetime.now(timezone.utc) + timedelta(hours=2)).isoformat()
    bad_dur = client.post(
        "/api/v1/meetings/schedule",
        json={
            "title": "Too Short",
            "host_display_name": "Guest Host",
            "scheduled_start_at": future,
            "duration_minutes": 5,
        },
    )
    assert bad_dur.status_code == 400

    # Valid scheduled meeting
    ok_res = client.post(
        "/api/v1/meetings/schedule",
        json={
            "title": "Design Review",
            "description": "Review Milestone 1",
            "host_display_name": "Guest Host",
            "scheduled_start_at": future,
            "duration_minutes": 45,
        },
    )
    assert ok_res.status_code == 201
    created = ok_res.json()["meeting"]
    assert created["status"] == "scheduled"
    assert created["meeting_type"] == "scheduled"

    # Appears in upcoming list
    list_res = client.get("/api/v1/meetings?filter=upcoming")
    assert list_res.status_code == 200
    upcoming = list_res.json()["upcoming"]
    assert len(upcoming) == 1
    assert upcoming[0]["id"] == created["id"]


def test_lookup_by_formatted_code_and_invite_token(client: TestClient) -> None:
    created = client.post(
        "/api/v1/meetings",
        json={"host_display_name": "Guest Host"},
    ).json()["meeting"]

    code = created["meeting_code"]
    formatted = f"{code[:3]}-{code[3:6]}-{code[6:]}"

    by_formatted = client.get(f"/api/v1/meetings/lookup?identifier={formatted}")
    assert by_formatted.status_code == 200
    assert by_formatted.json()["id"] == created["id"]
    assert by_formatted.json()["can_join"] is True

    by_token = client.get(f"/api/v1/meetings/lookup?identifier={created['invite_token']}")
    assert by_token.status_code == 200
    assert by_token.json()["id"] == created["id"]

    not_found = client.get("/api/v1/meetings/lookup?identifier=0000000000")
    assert not_found.status_code == 404
    assert not_found.json()["detail"]["code"] == "MEETING_NOT_FOUND"


def test_scheduled_meeting_host_only_activation_and_participant_join(client: TestClient) -> None:
    future = (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat()
    sched = client.post(
        "/api/v1/meetings/schedule",
        json={
            "title": "Sprint Planning",
            "host_display_name": "Host User",
            "scheduled_start_at": future,
            "duration_minutes": 60,
        },
    ).json()
    code = sched["meeting"]["meeting_code"]
    host_secret = sched["host_secret"]

    # Non-host lookup shows can_join = False
    lookup_guest = client.get(f"/api/v1/meetings/lookup?identifier={code}")
    assert lookup_guest.status_code == 200
    assert lookup_guest.json()["can_join"] is False
    assert lookup_guest.json()["join_blocked_reason"] == "MEETING_NOT_STARTED"

    # Non-host cannot join/activate scheduled meeting -> 409 MEETING_NOT_STARTED
    guest_join = client.post(
        f"/api/v1/meetings/{code}/join",
        json={"display_name": "Guest 1", "client_session_id": "sess-guest-001"},
    )
    assert guest_join.status_code == 409
    assert guest_join.json()["detail"]["code"] == "MEETING_NOT_STARTED"

    # Spoofed is_host in JSON body is ignored when X-Host-Secret is invalid -> still 409
    spoof_join = client.post(
        f"/api/v1/meetings/{code}/join",
        headers={"X-Host-Secret": "wrong-secret"},
        json={
            "display_name": "Attacker",
            "client_session_id": "sess-attacker-001",
            "is_host": True,
        },
    )
    assert spoof_join.status_code == 409

    # Host with valid X-Host-Secret starts scheduled meeting early -> 200 & active
    host_join = client.post(
        f"/api/v1/meetings/{code}/join",
        headers={"X-Host-Secret": host_secret},
        json={"display_name": "Host User", "client_session_id": "sess-host-001"},
    )
    assert host_join.status_code == 200
    assert host_join.json()["participant"]["is_host"] is True
    assert host_join.json()["meeting"]["status"] == "active"
    assert host_join.json()["livekit"]["enabled"] is False

    # Now non-host can join!
    guest_join_ok = client.post(
        f"/api/v1/meetings/{code}/join",
        json={"display_name": "Guest 1", "client_session_id": "sess-guest-001"},
    )
    assert guest_join_ok.status_code == 200
    assert guest_join_ok.json()["participant"]["is_host"] is False
    assert len(guest_join_ok.json()["participants"]) == 2


def test_reconnect_same_client_session_does_not_duplicate_participant(client: TestClient) -> None:
    created = client.post("/api/v1/meetings", json={"host_display_name": "Host"}).json()
    code = created["meeting"]["meeting_code"]

    first = client.post(
        f"/api/v1/meetings/{code}/join",
        json={"display_name": "Priya", "client_session_id": "sess-priya-123"},
    )
    assert first.status_code == 200
    p1_id = first.json()["participant"]["id"]
    rejoin_token = first.json()["rejoin_token"]
    assert rejoin_token

    # Reclaiming the same client_session_id requires the server-issued rejoin credential.
    second = client.post(
        f"/api/v1/meetings/{code}/join",
        json={
            "display_name": "Priya Updated",
            "client_session_id": "sess-priya-123",
            "rejoin_token": rejoin_token,
        },
    )
    assert second.status_code == 200
    assert second.json()["participant"]["id"] == p1_id
    assert len(second.json()["participants"]) == 1
    # Every successful rejoin rotates the credential; the previous one cannot be used again
    # (outside an identical retry of the same attempt).
    rotated = second.json()["rejoin_token"]
    assert rotated and rotated != rejoin_token
    reused = client.post(
        f"/api/v1/meetings/{code}/join",
        json={"display_name": "Priya", "client_session_id": "sess-priya-123", "rejoin_token": rejoin_token},
    )
    assert reused.status_code == 409


def test_cancel_scheduled_meeting_auth_and_lifecycle(client: TestClient) -> None:
    future = (datetime.now(timezone.utc) + timedelta(hours=3)).isoformat()
    sched = client.post(
        "/api/v1/meetings/schedule",
        json={
            "title": "Cancelable Sync",
            "host_display_name": "Host",
            "scheduled_start_at": future,
            "duration_minutes": 30,
        },
    ).json()
    code = sched["meeting"]["meeting_code"]
    host_secret = sched["host_secret"]

    # Missing or wrong host secret -> 403
    no_auth = client.delete(f"/api/v1/meetings/{code}")
    assert no_auth.status_code == 403
    assert no_auth.json()["detail"]["code"] == "FORBIDDEN_HOST_ACTION"

    wrong_auth = client.delete(
        f"/api/v1/meetings/{code}",
        headers={"X-Host-Secret": "invalid-secret"},
    )
    assert wrong_auth.status_code == 403

    # Valid host cancels -> 200 cancelled
    ok = client.delete(
        f"/api/v1/meetings/{code}",
        headers={"X-Host-Secret": host_secret},
    )
    assert ok.status_code == 200
    assert ok.json() == {"status": "cancelled"}

    # Lookup & join now return 410 MEETING_CANCELLED
    lookup = client.get(f"/api/v1/meetings/lookup?identifier={code}")
    assert lookup.status_code == 410
    assert lookup.json()["detail"]["code"] == "MEETING_CANCELLED"

    join_res = client.post(
        f"/api/v1/meetings/{code}/join",
        headers={"X-Host-Secret": host_secret},
        json={"display_name": "Host", "client_session_id": "sess-host-999"},
    )
    assert join_res.status_code == 410
    assert join_res.json()["detail"]["code"] == "MEETING_CANCELLED"


def test_removed_participant_blocked_from_rejoining(
    client: TestClient, db_session: Session
) -> None:
    created = client.post("/api/v1/meetings", json={"host_display_name": "Host"}).json()
    code = created["meeting"]["meeting_code"]
    meeting_id = created["meeting"]["id"]

    joined = client.post(
        f"/api/v1/meetings/{code}/join",
        json={"display_name": "Removed User", "client_session_id": "sess-removed-1"},
    )
    assert joined.status_code == 200

    # Simulate Milestone 2 removal state in DB
    p = db_session.scalar(
        select(Participant).where(
            Participant.meeting_id == meeting_id,
            Participant.client_session_id == "sess-removed-1",
        )
    )
    assert p is not None
    p.status = "removed"
    p.participant_token_hash = None
    db_session.commit()

    rejoin = client.post(
        f"/api/v1/meetings/{code}/join",
        json={"display_name": "Removed User", "client_session_id": "sess-removed-1"},
    )
    assert rejoin.status_code == 403
    assert rejoin.json()["detail"]["code"] == "PARTICIPANT_REMOVED"


def test_ended_and_expired_meetings_return_410(
    client: TestClient, db_session: Session
) -> None:
    # 1. Ended meeting -> 410 MEETING_ENDED
    m1 = client.post("/api/v1/meetings", json={"host_display_name": "Host"}).json()["meeting"]
    row1 = db_session.scalar(select(Meeting).where(Meeting.id == m1["id"]))
    assert row1 is not None
    row1.status = "ended"
    db_session.commit()

    r1 = client.get(f"/api/v1/meetings/lookup?identifier={m1['meeting_code']}")
    assert r1.status_code == 410
    assert r1.json()["detail"]["code"] == "MEETING_ENDED"

    # 2. Idle instant meeting past 24h -> 410 MEETING_EXPIRED
    m2 = client.post("/api/v1/meetings", json={"host_display_name": "Host"}).json()["meeting"]
    row2 = db_session.scalar(select(Meeting).where(Meeting.id == m2["id"]))
    assert row2 is not None
    row2.last_activity_at = datetime.now(timezone.utc) - timedelta(hours=25)
    db_session.commit()

    r2 = client.get(f"/api/v1/meetings/lookup?identifier={m2['meeting_code']}")
    assert r2.status_code == 410
    assert r2.json()["detail"]["code"] == "MEETING_EXPIRED"

    # 3. Unstarted scheduled meeting past grace window -> 410 MEETING_EXPIRED
    future = (datetime.now(timezone.utc) + timedelta(minutes=30)).isoformat()
    m3 = client.post(
        "/api/v1/meetings/schedule",
        json={
            "title": "Missed Meeting",
            "host_display_name": "Host",
            "scheduled_start_at": future,
            "duration_minutes": 30,
        },
    ).json()["meeting"]
    row3 = db_session.scalar(select(Meeting).where(Meeting.id == m3["id"]))
    assert row3 is not None
    row3.scheduled_start_at = datetime.now(timezone.utc) - timedelta(minutes=120)
    db_session.commit()

    r3 = client.get(f"/api/v1/meetings/lookup?identifier={m3['meeting_code']}")
    assert r3.status_code == 410
    assert r3.json()["detail"]["code"] == "MEETING_EXPIRED"


def test_app_startup_does_not_touch_dev_database(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Verify TestClient startup initializes only its configured DB, never default app.db."""
    from pathlib import Path as _Path  # noqa: F401
    from app.config import Settings
    from app.main import create_app

    work_dir = tmp_path / "cwd"
    work_dir.mkdir()
    monkeypatch.chdir(work_dir)

    isolated_db = tmp_path / "isolated.db"
    isolated_settings = Settings(
        database_url=f"sqlite:///{isolated_db.as_posix()}",
        allowed_origins="http://localhost:3000",
        app_base_url="http://localhost:3000",
        host_auth_pepper="test-pepper",
    )
    isolated_app = create_app(isolated_settings)

    with JoinDefaultsTestClient(isolated_app) as local_client:
        res = local_client.get("/health")
        assert res.status_code == 200

    assert isolated_db.exists()
    assert not (work_dir / "app.db").exists()


def test_database_check_constraints(db_session: Session) -> None:
    """Verify SQLite CHECK constraints reject invalid scheduled_start_at and meeting_code."""
    from sqlalchemy.exc import IntegrityError

    # 1. Scheduled meeting without scheduled_start_at -> IntegrityError
    bad_scheduled = Meeting(
        meeting_code="1234567890",
        invite_token="tok-bad-sched",
        title="No Start Time",
        meeting_type="scheduled",
        status="scheduled",
        host_display_name="Host",
        host_secret_hash="h" * 64,
        scheduled_start_at=None,
        duration_minutes=30,
    )
    db_session.add(bad_scheduled)
    with pytest.raises(IntegrityError):
        db_session.commit()
    db_session.rollback()

    # 2. Invalid meeting_code formats (too short, non-numeric, too long) -> IntegrityError
    for idx, bad_code in enumerate(["12345", "123456789a", "12345678901"]):
        bad_code_row = Meeting(
            meeting_code=bad_code,
            invite_token=f"tok-bad-code-{idx}",
            title="Bad Code",
            meeting_type="instant",
            status="active",
            host_display_name="Host",
            host_secret_hash="h" * 64,
            duration_minutes=60,
        )
        db_session.add(bad_code_row)
        with pytest.raises(IntegrityError):
            db_session.commit()
        db_session.rollback()


def test_meeting_code_collision_retries_and_handles_exhaustion(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Verify meeting creation retries on meeting_code collision and never leaks IntegrityError."""
    from app.services import meeting_service

    first = client.post("/api/v1/meetings", json={"host_display_name": "Host 1"})
    assert first.status_code == 201
    existing_code = first.json()["meeting"]["meeting_code"]

    # Scenario A: 2 collisions followed by a unique code -> succeeds with 201
    sequence = iter([existing_code, existing_code, "9988776655"])
    monkeypatch.setattr(
        meeting_service, "generate_unique_meeting_code", lambda _db: next(sequence)
    )
    recovered = client.post("/api/v1/meetings", json={"host_display_name": "Host 2"})
    assert recovered.status_code == 201
    assert recovered.json()["meeting"]["meeting_code"] == "9988776655"

    # Scenario B: All attempts collide -> returns structured 500 INTERNAL_ERROR, not unhandled IntegrityError
    monkeypatch.setattr(
        meeting_service, "generate_unique_meeting_code", lambda _db: existing_code
    )
    exhausted = client.post("/api/v1/meetings", json={"host_display_name": "Host 3"})
    assert exhausted.status_code == 500
    assert exhausted.json()["detail"]["code"] == "INTERNAL_ERROR"


def test_create_app_uses_instance_settings_without_overrides(tmp_path: Path) -> None:
    """Verify create_app(custom_settings) uses its own settings without dependency_overrides."""
    from app.config import Settings
    from app.main import create_app

    custom_db = tmp_path / "custom_instance.db"
    custom_settings = Settings(
        database_url=f"sqlite:///{custom_db.as_posix()}",
        allowed_origins="https://custom.example.com",
        app_base_url="https://custom.example.com",
        host_auth_pepper="custom-instance-pepper",
    )
    custom_app = create_app(custom_settings)
    assert custom_app.dependency_overrides == {}

    with JoinDefaultsTestClient(custom_app) as custom_client:
        custom_client.headers.update({"X-Workspace-Key": "custom-workspace-key-0001"})
        res = custom_client.post(
            "/api/v1/meetings",
            json={"title": "Custom App Sync", "host_display_name": "Host"},
        )
        assert res.status_code == 201
        data = res.json()
        assert data["meeting"]["invite_url"].startswith("https://custom.example.com/join/")
