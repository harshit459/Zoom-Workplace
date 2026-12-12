"""Tests for permanent deletion of terminal (ended/expired/cancelled) meetings."""


def test_delete_ended_meeting_succeeds_for_owner_and_blocks_others(client):
    ws_owner = "ws-delete-owner-0001"
    ws_other = "ws-delete-other-0002"

    create_res = client.post(
        "/api/v1/meetings",
        json={"host_display_name": "Host Alice", "title": "To Be Deleted"},
        headers={"X-Workspace-Key": ws_owner},
    )
    assert create_res.status_code == 201
    code = create_res.json()["meeting"]["meeting_code"]
    host_secret = create_res.json()["host_secret"]

    # Active meeting cannot be deleted (409)
    res_active = client.delete(
        f"/api/v1/meetings/{code}/history",
        headers={"X-Workspace-Key": ws_owner},
    )
    assert res_active.status_code == 409

    # Join as host and end the meeting
    join_res = client.post(
        f"/api/v1/meetings/{code}/join",
        json={
            "display_name": "Host Alice",
            "client_session_id": "sess-delete-1",
        },
        headers={"X-Host-Secret": host_secret, "X-Workspace-Key": ws_owner},
    )
    assert join_res.status_code == 200
    host_token = join_res.json()["participant_token"]

    end_res = client.post(
        f"/api/v1/meetings/{code}/end",
        headers={"Authorization": f"Bearer {host_token}"},
    )
    assert end_res.status_code == 200

    # Other workspace cannot delete (403)
    res_forbidden = client.delete(
        f"/api/v1/meetings/{code}/history",
        headers={"X-Workspace-Key": ws_other},
    )
    assert res_forbidden.status_code == 403

    # Owner workspace deletes successfully
    res_delete = client.delete(
        f"/api/v1/meetings/{code}/history",
        headers={"X-Workspace-Key": ws_owner},
    )
    assert res_delete.status_code == 200
    assert res_delete.json() == {"status": "deleted"}

    # No longer returned in workspace list
    list_res = client.get("/api/v1/meetings", headers={"X-Workspace-Key": ws_owner})
    assert list_res.status_code == 200
    assert all(m["meeting_code"] != code for m in list_res.json()["recent"])
