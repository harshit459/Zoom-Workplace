"""Milestone 2 WebSocket tests: auth, close codes, broadcasts, heartbeat, reconnect, cleanup."""

from pathlib import Path

from fastapi.testclient import TestClient
import pytest
from starlette.websockets import WebSocketDisconnect

from app.config import Settings
from app.main import create_app


def _create_and_join(
    client: TestClient,
    host_name: str = "Host",
    guest_name: str = "Guest 1",
):
    created = client.post("/api/v1/meetings", json={"host_display_name": host_name}).json()
    code = created["meeting"]["meeting_code"]
    host_secret = created["host_secret"]

    host_join = client.post(
        f"/api/v1/meetings/{code}/join",
        headers={"X-Host-Secret": host_secret},
        json={"display_name": host_name, "client_session_id": "sess-host-001"},
    ).json()

    guest_join = client.post(
        f"/api/v1/meetings/{code}/join",
        json={"display_name": guest_name, "client_session_id": "sess-guest-001"},
    ).json()
    return code, host_secret, host_join, guest_join


def test_ws_valid_connection_receives_room_state_and_pong(client: TestClient) -> None:
    code, _secret, host_join, guest_join = _create_and_join(client)

    with client.websocket_connect(
        f"/ws/meetings/{code}?token={guest_join['participant_token']}"
    ) as ws:
        msg = ws.receive_json()
        assert msg["type"] == "room_state"
        pids = {p["id"] for p in msg["payload"]["participants"]}
        assert host_join["participant"]["id"] in pids
        assert guest_join["participant"]["id"] in pids

        ws.send_json({"type": "ping", "payload": {}})
        pong = ws.receive_json()
        assert pong == {"type": "pong", "payload": {}}


def test_ws_rejects_invalid_token_removed_and_ended_meeting(client: TestClient) -> None:
    code, host_secret, _host_join, guest_join = _create_and_join(client)

    # 1. Invalid token -> 4001
    with pytest.raises(WebSocketDisconnect) as exc_info:
        with client.websocket_connect(f"/ws/meetings/{code}?token=bad-token"):
            pass
    assert exc_info.value.code == 4001

    # 2. Missing token -> 4001
    with pytest.raises(WebSocketDisconnect) as exc_info2:
        with client.websocket_connect(f"/ws/meetings/{code}"):
            pass
    assert exc_info2.value.code == 4001

    # 3. Removed participant -> 4003 (with client_session_id) and 4001 (with old cleared token only)
    rem = client.post(
        f"/api/v1/meetings/{code}/participants/{guest_join['participant']['id']}/remove",
        headers={"X-Host-Secret": host_secret},
    )
    assert rem.status_code == 200

    with pytest.raises(WebSocketDisconnect) as exc_rem:
        with client.websocket_connect(
            f"/ws/meetings/{code}?token={guest_join['participant_token']}&client_session_id=sess-guest-001"
        ):
            pass
    assert exc_rem.value.code == 4003

    with pytest.raises(WebSocketDisconnect) as exc_old_tok:
        with client.websocket_connect(
            f"/ws/meetings/{code}?token={guest_join['participant_token']}"
        ):
            pass
    assert exc_old_tok.value.code == 4001

    # 4. Ended meeting -> 4010
    end_res = client.post(
        f"/api/v1/meetings/{code}/end",
        headers={"X-Host-Secret": host_secret},
    )
    assert end_res.status_code == 200

    with pytest.raises(WebSocketDisconnect) as exc_end:
        with client.websocket_connect(f"/ws/meetings/{code}?token=anything"):
            pass
    assert exc_end.value.code == 4010


def test_ws_two_clients_join_media_update_and_leave_cleanup(
    client: TestClient, test_app
) -> None:
    code, _secret, host_join, guest_join = _create_and_join(client)
    room_manager = test_app.state.room_manager

    with client.websocket_connect(
        f"/ws/meetings/{code}?token={host_join['participant_token']}"
    ) as ws_host:
        assert ws_host.receive_json()["type"] == "room_state"
        assert room_manager.get_connection_count(code) == 1

        with client.websocket_connect(
            f"/ws/meetings/{code}?token={guest_join['participant_token']}"
        ) as ws_guest:
            assert ws_guest.receive_json()["type"] == "room_state"
            joined_evt = ws_host.receive_json()
            assert joined_evt["type"] == "participant_joined"
            assert joined_evt["payload"]["participant"]["id"] == guest_join["participant"]["id"]
            assert room_manager.get_connection_count(code) == 2

            # Media state update broadcasts to both
            ws_guest.send_json(
                {"type": "media_state_update", "payload": {"is_muted": True, "is_video_on": False}}
            )
            upd_host = ws_host.receive_json()
            upd_guest = ws_guest.receive_json()
            assert upd_host["type"] == "participant_updated"
            assert upd_host["payload"]["participant"]["is_muted"] is True
            assert upd_host["payload"]["participant"]["is_video_on"] is False
            assert upd_guest["type"] == "participant_updated"

            # Graceful leave_meeting
            ws_guest.send_json({"type": "leave_meeting", "payload": {}})
            left_evt = ws_host.receive_json()
            assert left_evt == {
                "type": "participant_left",
                "payload": {"participant_id": guest_join["participant"]["id"], "reason": "left"},
            }

        assert room_manager.get_connection_count(code) == 1

    # Host socket disconnected -> cleaned up completely
    assert room_manager.get_connection_count(code) == 0


def test_ws_reconnect_replaces_socket_without_duplicate_participant(
    client: TestClient, test_app
) -> None:
    code, _secret, host_join, _guest_join = _create_and_join(client)
    room_manager = test_app.state.room_manager

    with client.websocket_connect(
        f"/ws/meetings/{code}?token={host_join['participant_token']}"
    ) as ws1:
        assert ws1.receive_json()["type"] == "room_state"
        assert room_manager.get_connection_count(code) == 1

        # Rejoin via REST with same client_session_id
        rejoined = client.post(
            f"/api/v1/meetings/{code}/join",
            json={"display_name": "Host", "client_session_id": "sess-host-001"},
        ).json()
        assert rejoined["participant"]["id"] == host_join["participant"]["id"]

        with client.websocket_connect(
            f"/ws/meetings/{code}?token={rejoined['participant_token']}"
        ) as ws2:
            state = ws2.receive_json()
            assert state["type"] == "room_state"
            assert room_manager.get_connection_count(code) == 1

    assert room_manager.get_connection_count(code) == 0


def test_room_manager_is_isolated_per_app_instance(tmp_path: Path) -> None:
    app1 = create_app(Settings(database_url=f"sqlite:///{(tmp_path / 'a.db').as_posix()}"))
    app2 = create_app(Settings(database_url=f"sqlite:///{(tmp_path / 'b.db').as_posix()}"))
    assert app1.state.room_manager is not app2.state.room_manager


def test_ws_stale_token_rejected_after_rest_reconnect(
    client: TestClient, test_app
) -> None:
    """Verify old WS loses authority immediately when participant reconnects via REST."""
    code, host_secret, host_join_a, guest_join = _create_and_join(client)
    room_manager = test_app.state.room_manager

    with (
        client.websocket_connect(f"/ws/meetings/{code}?token={host_join_a['participant_token']}") as ws_a,
        client.websocket_connect(f"/ws/meetings/{code}?token={guest_join['participant_token']}") as ws_guest,
    ):
        assert ws_a.receive_json()["type"] == "room_state"
        assert ws_a.receive_json()["type"] == "participant_joined"
        assert ws_guest.receive_json()["type"] == "room_state"

        # Host reconnects via REST -> token B issued, token A invalidated
        host_join_b = client.post(
            f"/api/v1/meetings/{code}/join",
            headers={"X-Host-Secret": host_secret},
            json={"display_name": "Host", "client_session_id": "sess-host-001"},
        ).json()
        assert host_join_b["participant_token"] != host_join_a["participant_token"]

        # Original WS (token A) attempts privileged command -> rejected & closed (4001)
        ws_a.send_json({"type": "host_mute_all", "payload": {}})
        with pytest.raises(WebSocketDisconnect) as exc_stale:
            ws_a.receive_json()
        assert exc_stale.value.code == 4001

        # Stale WS A removed; only guest WS remains in RoomManager
        assert room_manager.get_connection_count(code) == 1

        # Token B connects and works normally
        with client.websocket_connect(
            f"/ws/meetings/{code}?token={host_join_b['participant_token']}"
        ) as ws_b:
            assert ws_b.receive_json()["type"] == "room_state"
            assert ws_guest.receive_json()["type"] == "participant_joined"
            assert room_manager.get_connection_count(code) == 2

            ws_b.send_json({"type": "host_mute_all", "payload": {}})
            assert ws_b.receive_json()["type"] == "host_muted_all"
            assert ws_b.receive_json()["type"] == "participant_updated"
            assert ws_guest.receive_json()["type"] == "host_muted_all"
            assert ws_guest.receive_json()["type"] == "participant_updated"


def test_ws_updates_last_activity_at_on_leave_and_disconnect(
    client: TestClient, db_session
) -> None:
    """Verify meeting.last_activity_at is updated on both graceful leave and abrupt disconnect."""
    from datetime import datetime, timedelta, timezone
    from sqlalchemy import select
    from app.models.meeting import Meeting
    from app.services.meeting_service import as_utc

    code, _secret, host_join, guest_join = _create_and_join(client)

    old_ts = datetime.now(timezone.utc) - timedelta(hours=2)
    m = db_session.scalar(select(Meeting).where(Meeting.meeting_code == code))
    assert m is not None
    m.last_activity_at = old_ts
    db_session.commit()

    # 1. Graceful leave updates last_activity_at
    with client.websocket_connect(
        f"/ws/meetings/{code}?token={guest_join['participant_token']}"
    ) as ws_guest:
        assert ws_guest.receive_json()["type"] == "room_state"
        ws_guest.send_json({"type": "leave_meeting", "payload": {}})

    db_session.expire_all()
    m_after_leave = db_session.scalar(select(Meeting).where(Meeting.meeting_code == code))
    assert m_after_leave is not None
    after_leave_ts = as_utc(m_after_leave.last_activity_at)
    assert after_leave_ts is not None and after_leave_ts > old_ts

    # 2. Abrupt disconnect updates last_activity_at
    m_after_leave.last_activity_at = old_ts
    db_session.commit()

    with client.websocket_connect(
        f"/ws/meetings/{code}?token={host_join['participant_token']}"
    ) as ws_host:
        assert ws_host.receive_json()["type"] == "room_state"

    db_session.expire_all()
    m_after_disc = db_session.scalar(select(Meeting).where(Meeting.meeting_code == code))
    assert m_after_disc is not None
    after_disc_ts = as_utc(m_after_disc.last_activity_at)
    assert after_disc_ts is not None and after_disc_ts > old_ts
