"""Comprehensive backend tests for public/private chat, chat permissions, reactions, raise hand, waiting room, and host security."""

from fastapi.testclient import TestClient

from tests.ws_helpers import ws_connect


def _join_raw(
    client: TestClient,
    code: str,
    session_id: str,
    display_name: str,
    host_secret: str | None = None,
    rejoin_token: str | None = None,
    workspace_key: str | None = None,
):
    headers = {"X-Workspace-Key": workspace_key or f"ws-{session_id}-key-0001"}
    if host_secret:
        headers["X-Host-Secret"] = host_secret
    body: dict[str, str] = {
        "display_name": display_name,
        "client_session_id": session_id,
    }
    if rejoin_token:
        body["rejoin_token"] = rejoin_token
    return client.post(f"/api/v1/meetings/{code}/join", json=body, headers=headers)


def _create_meeting(client: TestClient) -> tuple[str, str]:
    res = client.post(
        "/api/v1/meetings",
        json={"title": "Feature Sync", "host_display_name": "Host"},
        headers={"X-Workspace-Key": "ws-host-key-000001"},
    )
    assert res.status_code == 201
    data = res.json()
    return data["meeting"]["meeting_code"], data["host_secret"]


def _join(
    client: TestClient,
    code: str,
    session_id: str,
    name: str,
    host_secret: str | None = None,
    workspace_key: str | None = None,
) -> dict:
    res = _join_raw(
        client,
        code,
        session_id,
        display_name=name,
        host_secret=host_secret,
        workspace_key=workspace_key,
    )
    assert res.status_code == 200, res.text
    return res.json()


def test_public_and_private_chat_isolation_and_reconnect_restore(client: TestClient) -> None:
    code, secret = _create_meeting(client)
    host = _join(client, code, "sess-host-chat-01", "Host", host_secret=secret)
    alice = _join(client, code, "sess-alice-chat-01", "Alice")
    bob = _join(client, code, "sess-bob-chat-01", "Bob")
    charlie = _join(client, code, "sess-charlie-chat-01", "Charlie")

    with (
        ws_connect(client, code, host["participant_token"]) as ws_host,
        ws_connect(client, code, alice["participant_token"]) as ws_alice,
        ws_connect(client, code, bob["participant_token"]) as ws_bob,
        ws_connect(client, code, charlie["participant_token"]) as ws_charlie,
    ):
        # Drain initial room_state and join broadcasts
        assert ws_host.receive_json()["type"] == "room_state"
        assert ws_alice.receive_json()["type"] == "room_state"
        assert ws_bob.receive_json()["type"] == "room_state"
        assert ws_charlie.receive_json()["type"] == "room_state"

        # 1. Public message from Alice (even if payload attempts to spoof sender_id)
        ws_alice.send_json(
            {
                "type": "chat_message",
                "payload": {
                    "sender_id": host["participant"]["id"],
                    "recipient_id": None,
                    "content": "Hello Everyone!",
                },
            }
        )

        # Drain until everyone sees the public chat_message
        def _next_chat(ws):
            for _ in range(10):
                ev = ws.receive_json()
                if ev["type"] == "chat_message":
                    return ev["payload"]["message"]
            raise AssertionError("Expected chat_message event")

        pub_host = _next_chat(ws_host)
        pub_alice = _next_chat(ws_alice)
        pub_bob = _next_chat(ws_bob)
        pub_charlie = _next_chat(ws_charlie)

        for m in (pub_host, pub_alice, pub_bob, pub_charlie):
            assert m["content"] == "Hello Everyone!"
            # Server derived sender from authenticated session, ignoring spoofed sender_id
            assert m["sender_id"] == alice["participant"]["id"]
            assert m["recipient_id"] is None

        # 2. Private DM: Alice -> Bob
        ws_alice.send_json(
            {
                "type": "chat_message",
                "payload": {
                    "recipient_id": bob["participant"]["id"],
                    "content": "Secret DM for Bob",
                },
            }
        )
        dm_alice = _next_chat(ws_alice)
        dm_bob = _next_chat(ws_bob)
        assert dm_alice["content"] == "Secret DM for Bob"
        assert dm_bob["recipient_id"] == bob["participant"]["id"]

        # Host & Charlie must NEVER receive guest-to-guest private DM via REST or room_state
        host_hist = client.get(
            f"/api/v1/meetings/{code}/chat",
            headers={"Authorization": f"Bearer {host['participant_token']}"},
        ).json()
        charlie_hist = client.get(
            f"/api/v1/meetings/{code}/chat",
            headers={"Authorization": f"Bearer {charlie['participant_token']}"},
        ).json()
        bob_hist = client.get(
            f"/api/v1/meetings/{code}/chat",
            headers={"Authorization": f"Bearer {bob['participant_token']}"},
        ).json()

        assert [m["content"] for m in host_hist] == ["Hello Everyone!"]
        assert [m["content"] for m in charlie_hist] == ["Hello Everyone!"]
        assert [m["content"] for m in bob_hist] == ["Hello Everyone!", "Secret DM for Bob"]

    # 3. Bob reconnects and receives authorized chat_history in room_state
    bob_rejoin = _join_raw(
        client,
        code,
        "sess-bob-chat-01",
        display_name="Bob",
        rejoin_token=bob["rejoin_token"],
        workspace_key="ws-sess-bob-chat-01-key-0001",
    )
    assert bob_rejoin.status_code == 200
    with ws_connect(client, code, bob_rejoin.json()["participant_token"]) as ws_bob2:
        state = ws_bob2.receive_json()
        assert state["type"] == "room_state"
        assert [m["content"] for m in state["payload"]["chat_history"]] == [
            "Hello Everyone!",
            "Secret DM for Bob",
        ]


def test_chat_permissions_enforced_server_side(client: TestClient) -> None:
    code, secret = _create_meeting(client)
    host = _join(client, code, "sess-host-perm-01", "Host", host_secret=secret)
    alice = _join(client, code, "sess-alice-perm-01", "Alice")
    bob = _join(client, code, "sess-bob-perm-01", "Bob")

    # Non-host cannot change settings
    forbid = client.patch(
        f"/api/v1/meetings/{code}/settings",
        json={"chat_permission": "no_one"},
        headers={"Authorization": f"Bearer {alice['participant_token']}"},
    )
    assert forbid.status_code == 403

    with ws_connect(client, code, alice["participant_token"]) as ws_alice:
        assert ws_alice.receive_json()["type"] == "room_state"

        # Set to no_one
        res = client.patch(
            f"/api/v1/meetings/{code}/settings",
            json={"chat_permission": "no_one"},
            headers={"Authorization": f"Bearer {host['participant_token']}"},
        )
        assert res.status_code == 200
        assert res.json()["chat_permission"] == "no_one"

        ws_alice.send_json({"type": "chat_message", "payload": {"content": "Blocked"}})
        ev = ws_alice.receive_json()
        while ev["type"] == "meeting_settings_updated":
            ev = ws_alice.receive_json()
        assert ev["type"] == "error"
        assert ev["payload"]["code"] == "CHAT_DISABLED"

        # Set to host_only: guest -> guest DM blocked, guest -> host allowed
        client.patch(
            f"/api/v1/meetings/{code}/settings",
            json={"chat_permission": "host_only"},
            headers={"Authorization": f"Bearer {host['participant_token']}"},
        )
        ws_alice.send_json(
            {
                "type": "chat_message",
                "payload": {"recipient_id": bob["participant"]["id"], "content": "To Bob"},
            }
        )
        ev = ws_alice.receive_json()
        while ev["type"] == "meeting_settings_updated":
            ev = ws_alice.receive_json()
        assert ev["type"] == "error"
        assert ev["payload"]["code"] == "CHAT_HOST_ONLY"

        ws_alice.send_json(
            {
                "type": "chat_message",
                "payload": {"recipient_id": host["participant"]["id"], "content": "To Host"},
            }
        )
        ev = ws_alice.receive_json()
        while ev["type"] == "meeting_settings_updated":
            ev = ws_alice.receive_json()
        assert ev["type"] == "chat_message"
        assert ev["payload"]["message"]["content"] == "To Host"

        # Set to everyone: direct message blocked, public allowed
        client.patch(
            f"/api/v1/meetings/{code}/settings",
            json={"chat_permission": "everyone"},
            headers={"Authorization": f"Bearer {host['participant_token']}"},
        )
        ws_alice.send_json(
            {
                "type": "chat_message",
                "payload": {"recipient_id": host["participant"]["id"], "content": "DM blocked"},
            }
        )
        ev = ws_alice.receive_json()
        while ev["type"] == "meeting_settings_updated":
            ev = ws_alice.receive_json()
        assert ev["type"] == "error"
        assert ev["payload"]["code"] == "DIRECT_CHAT_DISABLED"


def test_reactions_raise_hand_and_host_lower_hand(client: TestClient) -> None:
    code, secret = _create_meeting(client)
    host = _join(client, code, "sess-host-react-01", "Host", host_secret=secret)
    alice = _join(client, code, "sess-alice-react-01", "Alice")

    with (
        ws_connect(client, code, host["participant_token"]) as ws_host,
        ws_connect(client, code, alice["participant_token"]) as ws_alice,
    ):
        assert ws_host.receive_json()["type"] == "room_state"
        assert ws_alice.receive_json()["type"] == "room_state"

        # Alice raises hand & sends reaction
        ws_alice.send_json({"type": "raise_hand", "payload": {"raised": True}})
        ws_alice.send_json({"type": "reaction", "payload": {"emoji": "👍"}})

        seen_hand = False
        seen_reaction = False
        for _ in range(10):
            ev = ws_host.receive_json()
            if ev["type"] == "hand_state_updated" and ev["payload"]["hand_raised"] is True:
                seen_hand = True
            if ev["type"] == "reaction" and ev["payload"]["emoji"] == "👍":
                seen_reaction = True
            if seen_hand and seen_reaction:
                break
        assert seen_hand and seen_reaction

        # Host lowers Alice's hand via REST
        lower_res = client.post(
            f"/api/v1/meetings/{code}/participants/{alice['participant']['id']}/lower-hand",
            headers={"Authorization": f"Bearer {host['participant_token']}"},
        )
        assert lower_res.status_code == 200

        # Disable reactions for guests
        client.patch(
            f"/api/v1/meetings/{code}/settings",
            json={"allow_reactions": False},
            headers={"Authorization": f"Bearer {host['participant_token']}"},
        )
        ws_alice.send_json({"type": "reaction", "payload": {"emoji": "❤️"}})
        for _ in range(10):
            ev = ws_alice.receive_json()
            if ev["type"] == "error":
                assert ev["payload"]["code"] == "REACTIONS_DISABLED"
                break
        else:
            raise AssertionError("Expected REACTIONS_DISABLED error")


def test_lock_meeting_waiting_room_and_ended_lifecycle(client: TestClient) -> None:
    code, secret = _create_meeting(client)
    host = _join(client, code, "sess-host-sec-01", "Host", host_secret=secret)

    # Lock meeting -> new guest rejected with 403 MEETING_LOCKED
    lock_res = client.patch(
        f"/api/v1/meetings/{code}/settings",
        json={"is_locked": True},
        headers={"Authorization": f"Bearer {host['participant_token']}"},
    )
    assert lock_res.status_code == 200

    locked_join = _join_raw(
        client,
        code,
        "sess-locked-guest-01",
        display_name="Blocked",
        workspace_key="ws-locked-key-0001",
    )
    assert locked_join.status_code == 403
    assert locked_join.json()["detail"]["code"] == "MEETING_LOCKED"

    # Unlock + enable waiting room
    client.patch(
        f"/api/v1/meetings/{code}/settings",
        json={"is_locked": False, "waiting_room_enabled": True},
        headers={"Authorization": f"Bearer {host['participant_token']}"},
    )

    waiting = _join(client, code, "sess-wait-guest-01", "Waiting Guest")
    assert waiting["participant_status"] == "waiting"
    assert waiting["livekit"]["enabled"] is False

    # Non-host cannot admit
    forbid_admit = client.post(
        f"/api/v1/meetings/{code}/participants/{waiting['participant']['id']}/admit",
        headers={"Authorization": f"Bearer {waiting['participant_token']}"},
    )
    assert forbid_admit.status_code == 403

    with ws_connect(client, code, waiting["participant_token"]) as ws_wait:
        ev = ws_wait.receive_json()
        assert ev["type"] == "waiting_room"

        admit_res = client.post(
            f"/api/v1/meetings/{code}/participants/{waiting['participant']['id']}/admit",
            headers={"Authorization": f"Bearer {host['participant_token']}"},
        )
        assert admit_res.status_code == 200

        admitted_ev = ws_wait.receive_json()
        assert admitted_ev["type"] == "admitted"
        assert admitted_ev["payload"]["participant"]["id"] == waiting["participant"]["id"]

    # End meeting -> chat & settings return 410
    end_res = client.post(
        f"/api/v1/meetings/{code}/end",
        headers={"Authorization": f"Bearer {host['participant_token']}"},
    )
    assert end_res.status_code == 200

    chat_after_end = client.get(
        f"/api/v1/meetings/{code}/chat",
        headers={"Authorization": f"Bearer {host['participant_token']}"},
    )
    assert chat_after_end.status_code == 410
