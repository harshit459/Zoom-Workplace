"""Regression tests for validation serialization, workspace ownership, startup reconciliation, and active host checks."""

from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi.testclient import TestClient

from tests.client_helpers import JoinDefaultsTestClient
from sqlalchemy import select, text
from starlette.websockets import WebSocketDisconnect
import pytest

from app.config import Settings
from app.database import create_db_engine, init_db
from app.main import create_app
from app.models.meeting import Meeting
from app.models.participant import Participant
from ws_helpers import ws_connect


def test_whitespace_validation_returns_400_not_500(client: TestClient) -> None:
    future = (datetime.now(timezone.utc) + timedelta(hours=2)).isoformat()

    # 1. Whitespace-only scheduled meeting title -> 400 VALIDATION_ERROR
    r1 = client.post(
        "/api/v1/meetings/schedule",
        json={
            "title": "   ",
            "host_display_name": "Host",
            "scheduled_start_at": future,
            "duration_minutes": 30,
        },
    )
    assert r1.status_code == 400
    assert r1.json()["detail"]["code"] == "VALIDATION_ERROR"

    # 2. Whitespace-only scheduled host name -> 400 VALIDATION_ERROR
    r2 = client.post(
        "/api/v1/meetings/schedule",
        json={
            "title": "Valid Title",
            "host_display_name": "   \t ",
            "scheduled_start_at": future,
            "duration_minutes": 30,
        },
    )
    assert r2.status_code == 400
    assert r2.json()["detail"]["code"] == "VALIDATION_ERROR"

    # 3. Whitespace-only instant meeting host name -> 400 VALIDATION_ERROR
    r3 = client.post(
        "/api/v1/meetings",
        json={"title": "Instant", "host_display_name": "   "},
    )
    assert r3.status_code == 400
    assert r3.json()["detail"]["code"] == "VALIDATION_ERROR"


def test_workspace_scoped_ownership_and_public_invite_join(test_app) -> None:
    ws_a = {"X-Workspace-Key": "workspace-alpha-secret-key-1111"}
    ws_b = {"X-Workspace-Key": "workspace-beta-secret-key-2222"}

    with JoinDefaultsTestClient(test_app) as raw_client:
        # Missing workspace key rejected on create/schedule/list
        assert raw_client.get("/api/v1/meetings").status_code == 401
        assert (
            raw_client.post("/api/v1/meetings", json={"host_display_name": "Anon"}).status_code
            == 401
        )

        # Workspace A creates a meeting
        created = raw_client.post(
            "/api/v1/meetings",
            headers=ws_a,
            json={"title": "Alpha Secret Sync", "host_display_name": "Alice"},
        )
        assert created.status_code == 201
        meeting = created.json()["meeting"]
        assert "owner_workspace_hash" not in meeting

        # Workspace A lists its own meeting
        list_a = raw_client.get("/api/v1/meetings", headers=ws_a).json()
        assert len(list_a["recent"]) == 1
        assert list_a["recent"][0]["id"] == meeting["id"]
        assert "owner_workspace_hash" not in list_a["recent"][0]

        # Workspace B cannot see Workspace A's meeting
        list_b = raw_client.get("/api/v1/meetings", headers=ws_b).json()
        assert list_b["upcoming"] == []
        assert list_b["recent"] == []

        # Public invitation lookup works without X-Workspace-Key
        lookup = raw_client.get(
            f"/api/v1/meetings/lookup?identifier={meeting['invite_token']}"
        )
        assert lookup.status_code == 200
        assert lookup.json()["can_join"] is True

        # Joining requires the guest browser's own X-Workspace-Key (any browser profile has one);
        # it does not need to match the meeting owner's workspace.
        no_key = raw_client.post(
            f"/api/v1/meetings/{meeting['meeting_code']}/join",
            json={"display_name": "Guest", "client_session_id": "sess-pub-guest-1"},
        )
        assert no_key.status_code == 401
        assert no_key.json()["detail"]["code"] == "WORKSPACE_KEY_REQUIRED"
        joined = raw_client.post(
            f"/api/v1/meetings/{meeting['meeting_code']}/join",
            headers={"X-Workspace-Key": "guest-browser-profile-key-9999"},
            json={"display_name": "Guest", "client_session_id": "sess-pub-guest-1"},
        )
        assert joined.status_code == 200


def test_sqlite_additive_migration_preserves_legacy_rows_unexposed(tmp_path: Path) -> None:
    db_file = tmp_path / "legacy.db"
    db_url = f"sqlite:///{db_file.as_posix()}"
    engine = create_db_engine(db_url)

    # Create legacy meetings table without owner_workspace_hash
    with engine.begin() as conn:
        conn.execute(
            text(
                """
                CREATE TABLE meetings (
                    id VARCHAR(36) PRIMARY KEY,
                    meeting_code VARCHAR(12) NOT NULL UNIQUE,
                    invite_token VARCHAR(32) NOT NULL UNIQUE,
                    title VARCHAR(120) NOT NULL,
                    description TEXT,
                    meeting_type VARCHAR(16) NOT NULL,
                    status VARCHAR(16) NOT NULL,
                    host_display_name VARCHAR(60) NOT NULL,
                    host_secret_hash VARCHAR(64) NOT NULL,
                    scheduled_start_at DATETIME,
                    duration_minutes INTEGER NOT NULL,
                    started_at DATETIME,
                    ended_at DATETIME,
                    last_activity_at DATETIME NOT NULL,
                    created_at DATETIME NOT NULL,
                    updated_at DATETIME NOT NULL
                );
                """
            )
        )
        conn.execute(
            text(
                """
                INSERT INTO meetings (
                    id, meeting_code, invite_token, title, meeting_type, status,
                    host_display_name, host_secret_hash, duration_minutes,
                    last_activity_at, created_at, updated_at
                ) VALUES (
                    'legacy-1', '1122334455', 'legacy-tok', 'Legacy Meeting', 'instant', 'active',
                    'Legacy Host', 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
                    60, '2026-12-12T00:00:00', '2026-12-12T00:00:00', '2026-12-12T00:00:00'
                );
                """
            )
        )
    engine.dispose()

    # Booting app applies additive migration idempotently and preserves legacy row
    app = create_app(Settings(database_url=db_url))
    with JoinDefaultsTestClient(app) as client:
        res = client.get(
            "/api/v1/meetings",
            headers={"X-Workspace-Key": "any-workspace-key-123456"},
        )
        assert res.status_code == 200
        assert res.json() == {"upcoming": [], "recent": []}

        # Legacy meeting is still preserved in DB
        with app.state.session_local() as db:
            legacy = db.scalar(select(Meeting).where(Meeting.id == "legacy-1"))
            assert legacy is not None
            assert legacy.owner_workspace_hash is None


def test_startup_reconciles_stale_joined_participants_across_restart(tmp_path: Path) -> None:
    db_file = tmp_path / "restart.db"
    settings = Settings(
        database_url=f"sqlite:///{db_file.as_posix()}",
        host_auth_pepper="restart-pepper",
    )
    ws_headers = {"X-Workspace-Key": "restart-workspace-key-1234"}

    # 1. Start instance A, create and join meeting
    app_a = create_app(settings)
    with JoinDefaultsTestClient(app_a) as client_a:
        created = client_a.post(
            "/api/v1/meetings",
            headers=ws_headers,
            json={"host_display_name": "Host"},
        ).json()
        code = created["meeting"]["meeting_code"]
        host_secret = created["host_secret"]

        joined = client_a.post(
            f"/api/v1/meetings/{code}/join",
            headers={"X-Host-Secret": host_secret, **ws_headers},
            json={"display_name": "Host", "client_session_id": "sess-restart-1"},
        ).json()
        old_token = joined["participant_token"]
        old_participant_id = joined["participant"]["id"]

    # 2. Start instance B on the same SQLite DB
    app_b = create_app(settings)
    with JoinDefaultsTestClient(app_b) as client_b:
        # Old participant is now 'left' and old token is invalid
        with app_b.state.session_local() as db:
            p = db.scalar(select(Participant).where(Participant.id == old_participant_id))
            assert p is not None
            assert p.status == "left"
            assert p.left_at is not None
            assert p.participant_token_hash is None

        with pytest.raises(WebSocketDisconnect) as exc_old:
            with ws_connect(client_b, code, old_token) as ws_rejected:
                ws_rejected.receive_json()
        assert exc_old.value.code == 4001

        # Rejoin using same client_session_id -> reuses same participant record with fresh token
        rejoined = client_b.post(
            f"/api/v1/meetings/{code}/join",
            headers={"X-Host-Secret": host_secret, **ws_headers},
            json={"display_name": "Host", "client_session_id": "sess-restart-1"},
        ).json()
        assert rejoined["participant"]["id"] == old_participant_id
        assert rejoined["participant_token"] != old_token


def test_host_controls_require_active_meeting(client: TestClient) -> None:
    future = (datetime.now(timezone.utc) + timedelta(hours=2)).isoformat()
    sched = client.post(
        "/api/v1/meetings/schedule",
        json={
            "title": "Unstarted Scheduled",
            "host_display_name": "Host",
            "scheduled_start_at": future,
            "duration_minutes": 30,
        },
    ).json()
    code = sched["meeting"]["meeting_code"]
    host_headers = {"X-Host-Secret": sched["host_secret"]}

    # All 4 room-control endpoints reject unstarted scheduled meeting with 409
    assert client.post(f"/api/v1/meetings/{code}/mute-all", headers=host_headers).status_code == 409
    assert (
        client.post(f"/api/v1/meetings/{code}/participants/fake-id/mute", headers=host_headers).status_code
        == 409
    )
    assert (
        client.post(f"/api/v1/meetings/{code}/participants/fake-id/remove", headers=host_headers).status_code
        == 409
    )
    assert client.post(f"/api/v1/meetings/{code}/end", headers=host_headers).status_code == 409

    # DELETE still cancels the scheduled meeting
    assert client.delete(f"/api/v1/meetings/{code}", headers=host_headers).status_code == 200
