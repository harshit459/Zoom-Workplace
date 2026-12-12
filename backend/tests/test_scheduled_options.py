"""Regression test for scheduled meeting Options round-trip and enforcement."""

from datetime import datetime, timedelta, timezone


def test_scheduled_meeting_options_persist_and_enforce(client):
    ws_host = "ws-sched-host-0001"
    ws_guest = "ws-sched-guest-0002"
    start_iso = (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat().replace("+00:00", "Z")

    sched_res = client.post(
        "/api/v1/meetings/schedule",
        json={
            "title": "Locked Options Sync",
            "host_display_name": "Host Alice",
            "scheduled_start_at": start_iso,
            "duration_minutes": 45,
            "waiting_room_enabled": False,
            "allow_unmute": False,
            "allow_video": False,
            "allow_screen_share": False,
            "allow_rename": False,
            "chat_permission": "host_only",
        },
        headers={"X-Workspace-Key": ws_host},
    )
    assert sched_res.status_code == 201
    meeting = sched_res.json()["meeting"]
    host_secret = sched_res.json()["host_secret"]
    code = meeting["meeting_code"]

    # Returned directly by POST /schedule
    assert meeting["allow_unmute"] is False
    assert meeting["allow_video"] is False
    assert meeting["allow_screen_share"] is False
    assert meeting["allow_rename"] is False
    assert meeting["chat_permission"] == "host_only"

    # Returned by GET /meetings
    list_res = client.get("/api/v1/meetings", headers={"X-Workspace-Key": ws_host})
    assert list_res.status_code == 200
    listed = next(m for m in list_res.json()["upcoming"] if m["meeting_code"] == code)
    assert listed["allow_unmute"] is False
    assert listed["allow_screen_share"] is False
    assert listed["allow_rename"] is False
    assert listed["chat_permission"] == "host_only"

    # Host starts meeting (unrestricted)
    host_join = client.post(
        f"/api/v1/meetings/{code}/join",
        json={"display_name": "Host Alice", "client_session_id": "sess-sched-host-1"},
        headers={"X-Host-Secret": host_secret, "X-Workspace-Key": ws_host},
    )
    assert host_join.status_code == 200
    assert host_join.json()["meeting"]["allow_unmute"] is False
    assert host_join.json()["meeting"]["chat_permission"] == "host_only"

    # Guest joins attempting mic on & video on -> clamped by meeting policy
    guest_join = client.post(
        f"/api/v1/meetings/{code}/join",
        json={
            "display_name": "Guest Bob",
            "client_session_id": "sess-sched-guest-1",
            "initial_muted": False,
            "initial_video_on": True,
        },
        headers={"X-Workspace-Key": ws_guest},
    )
    assert guest_join.status_code == 200
    g_data = guest_join.json()
    assert g_data["participant"]["is_muted"] is True
    assert g_data["participant"]["is_video_on"] is False
    assert g_data["meeting"]["allow_unmute"] is False
    assert g_data["meeting"]["allow_screen_share"] is False
    assert g_data["meeting"]["allow_rename"] is False
    assert g_data["meeting"]["chat_permission"] == "host_only"
