"""Phase 1 security regression tests.

Covers: participant identity takeover (S2), host privilege preservation, removed participants
rejoining with a new client_session_id (S1), first-message WebSocket auth, and LiveKit media
authorization following the meeting lifecycle (signed webhook enforcement + token TTL).
"""

import base64
import hashlib
import json
from collections.abc import Generator
from pathlib import Path

from fastapi.testclient import TestClient

from tests.client_helpers import JoinDefaultsTestClient
import jwt
from livekit import api
import pytest
from sqlalchemy import create_engine, inspect, text
from starlette.websockets import WebSocketDisconnect

from app.config import Settings
from app.database import init_db
from app.main import create_app
from ws_helpers import ws_connect

LK_KEY = "APIphase1key"
LK_SECRET = "phase1-livekit-signing-secret-0123456789"


def _create_meeting(client: TestClient) -> tuple[str, str]:
    created = client.post("/api/v1/meetings", json={"host_display_name": "Host"}).json()
    return created["meeting"]["meeting_code"], created["host_secret"]


def _join(
    client: TestClient,
    code: str,
    session_id: str,
    *,
    name: str = "User",
    host_secret: str | None = None,
    rejoin_token: str | None = None,
    workspace_key: str | None = None,
):
    headers: dict[str, str] = {}
    if host_secret:
        headers["X-Host-Secret"] = host_secret
    if workspace_key is not None:
        headers["X-Workspace-Key"] = workspace_key
    body: dict[str, object] = {"display_name": name, "client_session_id": session_id}
    if rejoin_token is not None:
        body["rejoin_token"] = rejoin_token
    return client.post(f"/api/v1/meetings/{code}/join", headers=headers, json=body)


# ---------------------------------------------------------------------------
# S2: identity takeover & host preservation
# ---------------------------------------------------------------------------


def test_join_issues_rejoin_token_and_hides_it_from_other_participants(client: TestClient) -> None:
    code, _secret = _create_meeting(client)
    first = _join(client, code, "sess-victim-0001", name="Victim")
    assert first.status_code == 200
    data = first.json()
    assert isinstance(data["rejoin_token"], str) and len(data["rejoin_token"]) >= 32
    assert data["rejoin_token"] != data["participant_token"]

    other = _join(client, code, "sess-other-00001", name="Other").json()
    for p in other["participants"]:
        assert set(p.keys()) == {"id", "display_name", "is_host", "is_muted", "is_video_on"}
    assert data["rejoin_token"] not in json.dumps(other)


def test_takeover_with_known_client_session_id_is_rejected(client: TestClient) -> None:
    code, _secret = _create_meeting(client)
    victim = _join(client, code, "sess-victim-0002", name="Victim").json()

    no_proof = _join(client, code, "sess-victim-0002", name="Attacker")
    assert no_proof.status_code == 409
    assert no_proof.json()["detail"]["code"] == "PARTICIPANT_SESSION_CONFLICT"

    wrong_proof = _join(client, code, "sess-victim-0002", name="Attacker", rejoin_token="x" * 43)
    assert wrong_proof.status_code == 409

    # Using the victim's participant_token as a rejoin token is not accepted either.
    token_as_proof = _join(
        client, code, "sess-victim-0002", name="Attacker", rejoin_token=victim["participant_token"]
    )
    assert token_as_proof.status_code == 409

    # The victim's session is untouched: name unchanged and token still authenticates the WS.
    with ws_connect(client, code, victim["participant_token"]) as ws:
        state = ws.receive_json()
        assert state["type"] == "room_state"
        names = {p["id"]: p["display_name"] for p in state["payload"]["participants"]}
        assert names[victim["participant"]["id"]] == "Victim"


def test_takeover_attempt_cannot_demote_host(client: TestClient) -> None:
    code, secret = _create_meeting(client)
    host = _join(client, code, "sess-host-00003", name="Host", host_secret=secret).json()
    assert host["participant"]["is_host"] is True

    attack = _join(client, code, "sess-host-00003", name="Attacker")
    assert attack.status_code == 409

    with ws_connect(client, code, host["participant_token"]) as ws:
        state = ws.receive_json()
        me = next(p for p in state["payload"]["participants"] if p["id"] == host["participant"]["id"])
        assert me["is_host"] is True
        assert me["display_name"] == "Host"


def test_authenticated_host_rejoin_without_host_secret_keeps_host(client: TestClient) -> None:
    code, secret = _create_meeting(client)
    host = _join(client, code, "sess-host-00004", name="Host", host_secret=secret).json()

    rejoin = _join(client, code, "sess-host-00004", name="Host", rejoin_token=host["rejoin_token"])
    assert rejoin.status_code == 200
    assert rejoin.json()["participant"]["id"] == host["participant"]["id"]
    assert rejoin.json()["participant"]["is_host"] is True

    # The refreshed participant token still authorizes host controls.
    mute_all = client.post(
        f"/api/v1/meetings/{code}/mute-all",
        headers={"Authorization": f"Bearer {rejoin.json()['participant_token']}"},
    )
    assert mute_all.status_code == 200


def test_host_secret_reclaims_host_row_but_not_guest_row(client: TestClient) -> None:
    code, secret = _create_meeting(client)
    host = _join(client, code, "sess-host-00005", name="Host", host_secret=secret).json()
    guest = _join(client, code, "sess-guest-0005", name="Guest").json()

    # Host who lost its rejoin token (e.g. cleared storage) can reclaim its own host row.
    reclaimed = _join(client, code, "sess-host-00005", name="Host", host_secret=secret)
    assert reclaimed.status_code == 200
    assert reclaimed.json()["participant"]["id"] == host["participant"]["id"]
    assert reclaimed.json()["participant"]["is_host"] is True
    new_rejoin = reclaimed.json()["rejoin_token"]
    assert new_rejoin and new_rejoin != host["rejoin_token"]

    # The old rejoin token is rotated out.
    stale = _join(client, code, "sess-host-00005", name="Host", rejoin_token=host["rejoin_token"])
    assert stale.status_code == 409

    # The host secret is not a credential for impersonating a guest.
    hijack_guest = _join(client, code, "sess-guest-0005", name="Guest", host_secret=secret)
    assert hijack_guest.status_code == 409
    assert guest["participant"]["is_host"] is False


def test_guest_rejoin_with_host_secret_is_promoted(client: TestClient) -> None:
    code, secret = _create_meeting(client)
    guest = _join(client, code, "sess-guest-0006", name="Creator").json()
    assert guest["participant"]["is_host"] is False

    promoted = _join(
        client,
        code,
        "sess-guest-0006",
        name="Creator",
        host_secret=secret,
        rejoin_token=guest["rejoin_token"],
    )
    assert promoted.status_code == 200
    assert promoted.json()["participant"]["is_host"] is True


# ---------------------------------------------------------------------------
# S1: removal
# ---------------------------------------------------------------------------


def _remove(client: TestClient, code: str, secret: str, participant_id: str) -> None:
    res = client.post(
        f"/api/v1/meetings/{code}/participants/{participant_id}/remove",
        headers={"X-Host-Secret": secret},
    )
    assert res.status_code == 200


def test_removed_participant_cannot_rejoin_with_new_client_session_id(client: TestClient) -> None:
    code, secret = _create_meeting(client)
    device = "removed-device-workspace-key-0001"
    guest = _join(client, code, "sess-rem-tab-0001", name="Guest", workspace_key=device).json()
    _remove(client, code, secret, guest["participant"]["id"])

    same_session = _join(client, code, "sess-rem-tab-0001", workspace_key=device)
    assert same_session.status_code == 403

    new_tab = _join(client, code, "sess-rem-tab-0002", workspace_key=device)
    assert new_tab.status_code == 403
    assert new_tab.json()["detail"]["code"] == "PARTICIPANT_REMOVED"

    duplicate_tab = _join(client, code, "sess-rem-tab-0003", workspace_key=device)
    assert duplicate_tab.status_code == 403

    # Another meeting is unaffected by the removal.
    other_code, _ = _create_meeting(client)
    assert _join(client, other_code, "sess-rem-tab-0004", workspace_key=device).status_code == 200


def test_removal_ban_does_not_block_host_on_same_device(client: TestClient) -> None:
    """Same-browser host + guest tabs: removing the guest must not lock out the host."""
    code, secret = _create_meeting(client)
    device = "shared-browser-workspace-key-01"
    host = _join(client, code, "sess-shared-host1", host_secret=secret, workspace_key=device).json()
    guest = _join(client, code, "sess-shared-gst01", workspace_key=device).json()
    _remove(client, code, secret, guest["participant"]["id"])

    host_rejoin = _join(
        client,
        code,
        "sess-shared-host1",
        host_secret=secret,
        rejoin_token=host["rejoin_token"],
        workspace_key=device,
    )
    assert host_rejoin.status_code == 200
    assert host_rejoin.json()["participant"]["is_host"] is True

    assert _join(client, code, "sess-shared-gst02", workspace_key=device).status_code == 403


def test_removal_ban_limitation_fresh_browser_profile_is_a_new_guest(client: TestClient) -> None:
    """Documented limit: without accounts, a different browser profile is indistinguishable."""
    code, secret = _create_meeting(client)
    guest = _join(client, code, "sess-limit-00001", workspace_key="first-browser-key-000001").json()
    _remove(client, code, secret, guest["participant"]["id"])
    fresh = _join(client, code, "sess-limit-00002", workspace_key="other-browser-key-000002")
    assert fresh.status_code == 200


# ---------------------------------------------------------------------------
# WebSocket: credentials never in URL
# ---------------------------------------------------------------------------


def test_ws_rejects_query_string_token_without_auth_frame(client: TestClient) -> None:
    code, _secret = _create_meeting(client)
    guest = _join(client, code, "sess-ws-query-001").json()

    with pytest.raises(WebSocketDisconnect) as exc:
        with client.websocket_connect(
            f"/ws/meetings/{code}?token={guest['participant_token']}"
        ) as ws:
            ws.send_json({"type": "ping", "payload": {}})
            ws.receive_json()
    assert exc.value.code == 4001


def test_ws_first_frame_must_be_auth(client: TestClient) -> None:
    code, _secret = _create_meeting(client)
    guest = _join(client, code, "sess-ws-frame-001").json()

    with pytest.raises(WebSocketDisconnect) as exc:
        with client.websocket_connect(f"/ws/meetings/{code}") as ws:
            ws.send_json({"type": "media_state_update", "payload": {"token": guest["participant_token"]}})
            ws.receive_json()
    assert exc.value.code == 4001

    with ws_connect(client, code, guest["participant_token"]) as ws_ok:
        assert ws_ok.receive_json()["type"] == "room_state"


# ---------------------------------------------------------------------------
# LiveKit: media authorization follows meeting lifecycle
# ---------------------------------------------------------------------------


@pytest.fixture()
def lk_client(tmp_path: Path) -> Generator[TestClient, None, None]:
    settings = Settings(
        database_url=f"sqlite:///{(tmp_path / 'lk_phase1.db').as_posix()}",
        host_auth_pepper="pepper",
        livekit_url="wss://phase1.livekit.test",
        livekit_api_key=LK_KEY,
        livekit_api_secret=LK_SECRET,
        livekit_reconcile_interval_seconds=0,  # sweep tested separately with a fake client
    )
    with JoinDefaultsTestClient(create_app(settings)) as c:
        c.headers.update({"X-Workspace-Key": "lk-phase1-workspace-key-001"})
        yield c


@pytest.fixture()
def lk_calls(monkeypatch) -> dict[str, list]:
    calls: dict[str, list] = {"delete_room": [], "remove_participant": []}

    async def _delete(_settings, room, client=None):
        calls["delete_room"].append(room)
        return "deleted"

    async def _remove(_settings, room, identity, client=None):
        calls["remove_participant"].append((room, identity))
        return "removed"

    monkeypatch.setattr("app.routers.livekit_webhook.delete_livekit_room", _delete)
    monkeypatch.setattr("app.routers.livekit_webhook.remove_livekit_identity", _remove)
    monkeypatch.setattr("app.routers.meetings.delete_livekit_room", _delete)
    monkeypatch.setattr("app.routers.meetings.remove_livekit_participant", _remove)
    return calls


def _signed_webhook(client: TestClient, payload: dict, secret: str = LK_SECRET):
    body = json.dumps(payload)
    digest = base64.b64encode(hashlib.sha256(body.encode()).digest()).decode()
    token = api.AccessToken(LK_KEY, secret).with_sha256(digest).to_jwt()
    return client.post(
        "/api/v1/livekit/webhook",
        content=body,
        headers={"Authorization": token, "Content-Type": "application/webhook+json"},
    )


def _lk_identity(join_response: dict) -> str:
    """The LiveKit identity the server issued ("<participant_id>:<generation>")."""
    return jwt.decode(join_response["livekit"]["token"], LK_SECRET, algorithms=["HS256"])["sub"]


def _participant_joined(code: str, identity: str) -> dict:
    return {"event": "participant_joined", "room": {"name": code}, "participant": {"identity": identity}}


def test_livekit_token_is_short_lived_and_not_admin(lk_client: TestClient) -> None:
    code, secret = _create_meeting(lk_client)
    host = _join(lk_client, code, "sess-lk-ttl-0001", host_secret=secret).json()
    claims = jwt.decode(host["livekit"]["token"], LK_SECRET, algorithms=["HS256"])
    assert claims["exp"] - claims["nbf"] <= 15 * 60
    assert claims["video"].get("roomAdmin", False) is False
    assert claims["video"].get("roomCreate", False) is False
    assert claims["video"]["room"] == code


def test_ended_meeting_rejects_new_media_authorization(lk_client: TestClient, lk_calls) -> None:
    code, secret = _create_meeting(lk_client)
    guest = _join(lk_client, code, "sess-lk-end-0001").json()
    assert lk_client.post(f"/api/v1/meetings/{code}/end", headers={"X-Host-Secret": secret}).status_code == 200
    assert lk_calls["delete_room"] == [code]

    # No new LiveKit token can be minted for an ended meeting.
    late = _join(lk_client, code, "sess-lk-end-0002")
    assert late.status_code == 410
    rejoin = _join(lk_client, code, "sess-lk-end-0001", rejoin_token=guest["rejoin_token"])
    assert rejoin.status_code == 410

    # A retained (still unexpired) LiveKit token that reconnects recreates the room: evicted.
    started = _signed_webhook(lk_client, {"event": "room_started", "room": {"name": code}})
    assert started.status_code == 200
    assert started.json()["action"] == "delete_room"

    joined = _signed_webhook(lk_client, _participant_joined(code, guest["participant"]["id"]))
    assert joined.json()["action"] == "delete_room"
    assert lk_calls["delete_room"] == [code, code, code]


def test_removed_participant_retained_livekit_token_is_evicted(lk_client: TestClient, lk_calls) -> None:
    code, secret = _create_meeting(lk_client)
    guest = _join(lk_client, code, "sess-lk-rem-0001").json()
    guest_id = guest["participant"]["id"]
    _remove(lk_client, code, secret, guest_id)
    assert lk_calls["remove_participant"] == [(code, guest_id)]

    res = _signed_webhook(lk_client, _participant_joined(code, guest_id))
    assert res.status_code == 200
    assert res.json()["action"] == "remove_participant"
    assert lk_calls["remove_participant"] == [(code, guest_id), (code, guest_id)]

    published = _signed_webhook(
        lk_client,
        {"event": "track_published", "room": {"name": code}, "participant": {"identity": guest_id}},
    )
    assert published.json()["action"] == "remove_participant"


def test_webhook_allows_authorized_participants_and_evicts_unknown_identities(
    lk_client: TestClient, lk_calls
) -> None:
    code, _secret = _create_meeting(lk_client)
    guest = _join(lk_client, code, "sess-lk-ok-00001").json()

    ok = _signed_webhook(lk_client, _participant_joined(code, _lk_identity(guest)))
    assert ok.json()["action"] == "none"

    room_ok = _signed_webhook(lk_client, {"event": "room_started", "room": {"name": code}})
    assert room_ok.json()["action"] == "none"

    unknown = _signed_webhook(lk_client, _participant_joined(code, "not-a-participant"))
    assert unknown.json()["action"] == "remove_participant"

    # Rooms outside this app's naming scheme are left alone.
    foreign = _signed_webhook(lk_client, {"event": "room_started", "room": {"name": "other-app-room"}})
    assert foreign.json()["action"] == "none"
    assert lk_calls["delete_room"] == []


def test_webhook_rejects_bad_signature_and_tampered_body(lk_client: TestClient, lk_calls) -> None:
    code, _secret = _create_meeting(lk_client)

    forged = _signed_webhook(lk_client, {"event": "room_started", "room": {"name": code}}, secret="wrong" * 8)
    assert forged.status_code == 401

    body = json.dumps({"event": "room_started", "room": {"name": code}})
    digest = base64.b64encode(hashlib.sha256(body.encode()).digest()).decode()
    token = api.AccessToken(LK_KEY, LK_SECRET).with_sha256(digest).to_jwt()
    tampered = lk_client.post(
        "/api/v1/livekit/webhook",
        content=body.replace("room_started", "participant_joined"),
        headers={"Authorization": token},
    )
    assert tampered.status_code == 401

    missing = lk_client.post("/api/v1/livekit/webhook", content=body)
    assert missing.status_code == 401
    assert lk_calls["delete_room"] == []


def test_webhook_unavailable_when_livekit_not_configured(client: TestClient) -> None:
    res = client.post("/api/v1/livekit/webhook", content="{}", headers={"Authorization": "x"})
    assert res.status_code == 503


# ---------------------------------------------------------------------------
# Migration
# ---------------------------------------------------------------------------


def test_participants_migration_adds_security_columns_without_data_loss(tmp_path: Path) -> None:
    engine = create_engine(f"sqlite:///{(tmp_path / 'legacy_participants.db').as_posix()}")
    with engine.begin() as conn:
        conn.execute(
            text(
                "CREATE TABLE participants (id VARCHAR(36) PRIMARY KEY, meeting_id VARCHAR(36) NOT NULL, "
                "display_name VARCHAR(60) NOT NULL, client_session_id VARCHAR(64) NOT NULL, "
                "participant_token_hash VARCHAR(64), is_host BOOLEAN NOT NULL, status VARCHAR(16) NOT NULL, "
                "is_muted BOOLEAN NOT NULL, is_video_on BOOLEAN NOT NULL, joined_at DATETIME NOT NULL, "
                "left_at DATETIME, last_seen_at DATETIME NOT NULL)"
            )
        )
        conn.execute(
            text(
                "INSERT INTO participants VALUES ('p-legacy', 'm-legacy', 'Old', 'sess-old', NULL, 0, "
                "'left', 0, 1, '2026-01-01 00:00:00', NULL, '2026-01-01 00:00:00')"
            )
        )

    init_db(engine)
    init_db(engine)  # idempotent

    columns = {c["name"] for c in inspect(engine).get_columns("participants")}
    assert {"rejoin_token_hash", "device_key_hash"} <= columns
    indexes = {i["name"] for i in inspect(engine).get_indexes("participants")}
    assert "ix_participants_meeting_device" in indexes
    with engine.connect() as conn:
        row = conn.execute(text("SELECT display_name, rejoin_token_hash FROM participants")).one()
    assert row == ("Old", None)
    engine.dispose()
