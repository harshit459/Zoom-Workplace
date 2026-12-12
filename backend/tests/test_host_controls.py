"""Milestone 2 host authorization and host control tests (REST & WebSocket)."""

from fastapi.testclient import TestClient
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.meeting import Meeting
from app.models.participant import Participant


def _setup_room(client: TestClient):
    created = client.post("/api/v1/meetings", json={"host_display_name": "Host"}).json()
    code = created["meeting"]["meeting_code"]
    host_secret = created["host_secret"]

    host_join = client.post(
        f"/api/v1/meetings/{code}/join",
        headers={"X-Host-Secret": host_secret},
        json={"display_name": "Host", "client_session_id": "sess-host-1"},
    ).json()

    guest_join = client.post(
        f"/api/v1/meetings/{code}/join",
        json={"display_name": "Guest", "client_session_id": "sess-guest-1"},
    ).json()
    return code, host_secret, host_join, guest_join


def test_non_host_forbidden_on_all_host_rest_endpoints(client: TestClient) -> None:
    code, _secret, host_join, guest_join = _setup_room(client)
    guest_headers = {"Authorization": f"Bearer {guest_join['participant_token']}"}
    guest_id = guest_join["participant"]["id"]
    host_id = host_join["participant"]["id"]

    assert client.post(f"/api/v1/meetings/{code}/mute-all", headers=guest_headers).status_code == 403
    assert (
        client.post(f"/api/v1/meetings/{code}/participants/{host_id}/mute", headers=guest_headers).status_code
        == 403
    )
    assert (
        client.post(f"/api/v1/meetings/{code}/participants/{guest_id}/remove", headers=guest_headers).status_code
        == 403
    )
    assert client.post(f"/api/v1/meetings/{code}/end", headers=guest_headers).status_code == 403


def test_host_mute_all_and_single_mute_broadcasts(
    client: TestClient, db_session: Session
) -> None:
    code, _secret, host_join, guest_join = _setup_room(client)
    host_headers = {"Authorization": f"Bearer {host_join['participant_token']}"}
    guest_id = guest_join["participant"]["id"]

    with client.websocket_connect(
        f"/ws/meetings/{code}?token={guest_join['participant_token']}"
    ) as ws_guest:
        assert ws_guest.receive_json()["type"] == "room_state"

        # 1. Mute single participant
        m_res = client.post(
            f"/api/v1/meetings/{code}/participants/{guest_id}/mute",
            headers=host_headers,
        )
        assert m_res.status_code == 200
        assert m_res.json()["is_muted"] is True

        evt1 = ws_guest.receive_json()
        evt2 = ws_guest.receive_json()
        assert evt1 == {"type": "force_mute", "payload": {"by_host_name": "Host"}}
        assert evt2["type"] == "participant_updated"
        assert evt2["payload"]["participant"]["is_muted"] is True

        # Unmute via WS, then test mute-all
        ws_guest.send_json({"type": "media_state_update", "payload": {"is_muted": False}})
        assert ws_guest.receive_json()["type"] == "participant_updated"

        all_res = client.post(f"/api/v1/meetings/{code}/mute-all", headers=host_headers)
        assert all_res.status_code == 200
        assert all_res.json() == {"muted_count": 1}

        evt_all = ws_guest.receive_json()
        evt_upd = ws_guest.receive_json()
        assert evt_all == {"type": "host_muted_all", "payload": {"by_host_name": "Host"}}
        assert evt_upd["type"] == "participant_updated"
        assert evt_upd["payload"]["participant"]["is_muted"] is True

    db_guest = db_session.scalar(select(Participant).where(Participant.id == guest_id))
    assert db_guest is not None and db_guest.is_muted is True


def test_host_remove_participant_closes_ws_and_invalidates_token(
    client: TestClient, db_session: Session, monkeypatch
) -> None:
    called = []

    async def _mock_lk_remove(_settings, meeting_code, participant_id):
        called.append((meeting_code, participant_id))

    monkeypatch.setattr("app.routers.meetings.remove_livekit_participant", _mock_lk_remove)

    code, _secret, host_join, guest_join = _setup_room(client)
    host_headers = {"Authorization": f"Bearer {host_join['participant_token']}"}
    guest_id = guest_join["participant"]["id"]

    with (
        client.websocket_connect(f"/ws/meetings/{code}?token={host_join['participant_token']}") as ws_host,
        client.websocket_connect(f"/ws/meetings/{code}?token={guest_join['participant_token']}") as ws_guest,
    ):
        assert ws_host.receive_json()["type"] == "room_state"
        assert ws_host.receive_json()["type"] == "participant_joined"
        assert ws_guest.receive_json()["type"] == "room_state"

        rem_res = client.post(
            f"/api/v1/meetings/{code}/participants/{guest_id}/remove",
            headers=host_headers,
        )
        assert rem_res.status_code == 200
        assert rem_res.json() == {"removed_participant_id": guest_id}

        kicked_evt = ws_guest.receive_json()
        assert kicked_evt["type"] == "kicked"

        left_evt = ws_host.receive_json()
        assert left_evt == {
            "type": "participant_left",
            "payload": {"participant_id": guest_id, "reason": "removed"},
        }

    assert called == [(code, guest_id)]

    db_guest = db_session.scalar(select(Participant).where(Participant.id == guest_id))
    assert db_guest is not None
    assert db_guest.status == "removed"
    assert db_guest.left_at is not None
    assert db_guest.participant_token_hash is None

    # Cannot rejoin with same client_session_id
    rejoin = client.post(
        f"/api/v1/meetings/{code}/join",
        json={"display_name": "Guest", "client_session_id": "sess-guest-1"},
    )
    assert rejoin.status_code == 403


def test_host_end_meeting_notifies_all_and_blocks_rejoin(
    client: TestClient, db_session: Session, monkeypatch
) -> None:
    deleted_rooms = []

    async def _mock_lk_delete(_settings, meeting_code):
        deleted_rooms.append(meeting_code)

    monkeypatch.setattr("app.routers.meetings.delete_livekit_room", _mock_lk_delete)

    code, host_secret, host_join, guest_join = _setup_room(client)

    with (
        client.websocket_connect(f"/ws/meetings/{code}?token={host_join['participant_token']}") as ws_host,
        client.websocket_connect(f"/ws/meetings/{code}?token={guest_join['participant_token']}") as ws_guest,
    ):
        assert ws_host.receive_json()["type"] == "room_state"
        assert ws_host.receive_json()["type"] == "participant_joined"
        assert ws_guest.receive_json()["type"] == "room_state"

        end_res = client.post(
            f"/api/v1/meetings/{code}/end",
            headers={"X-Host-Secret": host_secret},
        )
        assert end_res.status_code == 200
        assert end_res.json()["status"] == "ended"

        assert ws_host.receive_json()["type"] == "meeting_ended"
        assert ws_guest.receive_json()["type"] == "meeting_ended"

    assert deleted_rooms == [code]

    db_meeting = db_session.scalar(select(Meeting).where(Meeting.meeting_code == code))
    assert db_meeting is not None
    assert db_meeting.status == "ended"
    assert db_meeting.ended_at is not None

    # Subsequent join returns 410 MEETING_ENDED
    after_join = client.post(
        f"/api/v1/meetings/{code}/join",
        json={"display_name": "Late User", "client_session_id": "sess-late-1"},
    )
    assert after_join.status_code == 410
    assert after_join.json()["detail"]["code"] == "MEETING_ENDED"


def test_removed_host_or_participant_cannot_reuse_old_token_on_rest(client: TestClient) -> None:
    code, _secret, host_join, guest_join = _setup_room(client)
    host_headers = {"Authorization": f"Bearer {host_join['participant_token']}"}
    guest_id = guest_join["participant"]["id"]
    guest_headers = {"Authorization": f"Bearer {guest_join['participant_token']}"}

    rem = client.post(
        f"/api/v1/meetings/{code}/participants/{guest_id}/remove",
        headers=host_headers,
    )
    assert rem.status_code == 200

    # Old guest token is rejected on privileged endpoints
    assert client.post(f"/api/v1/meetings/{code}/mute-all", headers=guest_headers).status_code == 403


def test_ws_host_commands_verified_against_db_is_host(
    client: TestClient, monkeypatch
) -> None:
    async def _noop(*_args, **_kwargs):
        return None

    monkeypatch.setattr("app.routers.ws.remove_livekit_participant", _noop)
    monkeypatch.setattr("app.routers.ws.delete_livekit_room", _noop)

    code, _secret, host_join, guest_join = _setup_room(client)

    with (
        client.websocket_connect(f"/ws/meetings/{code}?token={host_join['participant_token']}") as ws_host,
        client.websocket_connect(f"/ws/meetings/{code}?token={guest_join['participant_token']}") as ws_guest,
    ):
        assert ws_host.receive_json()["type"] == "room_state"
        assert ws_host.receive_json()["type"] == "participant_joined"
        assert ws_guest.receive_json()["type"] == "room_state"

        # Non-host WS attempt to mute all is ignored
        ws_guest.send_json({"type": "host_mute_all", "payload": {}})

        # Host WS command mute all succeeds
        ws_host.send_json({"type": "host_mute_all", "payload": {}})
        assert ws_host.receive_json()["type"] == "host_muted_all"
        assert ws_host.receive_json()["type"] == "participant_updated"
        assert ws_guest.receive_json()["type"] == "host_muted_all"
        assert ws_guest.receive_json()["type"] == "participant_updated"

        # Host WS end meeting notifies all
        ws_host.send_json({"type": "host_end_meeting", "payload": {}})
        assert ws_host.receive_json()["type"] == "meeting_ended"
        assert ws_guest.receive_json()["type"] == "meeting_ended"
