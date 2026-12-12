"""Tests for server-side LiveKit SFU enforcement of allow_unmute, allow_video, allow_screen_share."""

import asyncio
from types import SimpleNamespace
import jwt

from fastapi.testclient import TestClient
from livekit import api

from app.config import Settings
from app.services.livekit_service import (
    build_livekit_join_info,
    sync_meeting_media_permissions,
)


def _livekit_settings() -> Settings:
    return Settings(
        database_url="sqlite:///:memory:",
        livekit_url="wss://example.livekit.cloud",
        livekit_api_key="test_api_key",
        livekit_api_secret="test_api_secret_at_least_32_characters_long",
    )


def test_guest_jwt_restricts_publish_sources_while_host_unrestricted() -> None:
    settings = _livekit_settings()

    guest = build_livekit_join_info(
        settings,
        "1234567890",
        "guest-1:1",
        "Guest",
        is_host=False,
        allow_unmute=False,
        allow_video=True,
        allow_screen_share=False,
    )
    assert guest.enabled is True and guest.token
    claims = jwt.decode(guest.token, options={"verify_signature": False})
    assert claims["video"]["canPublish"] is True
    assert claims["video"]["canPublishSources"] == ["camera"]
    assert claims["video"]["roomAdmin"] is False

    all_disabled = build_livekit_join_info(
        settings,
        "1234567890",
        "guest-2:1",
        "Silent Guest",
        is_host=False,
        allow_unmute=False,
        allow_video=False,
        allow_screen_share=False,
    )
    claims_none = jwt.decode(all_disabled.token, options={"verify_signature": False})
    assert claims_none["video"]["canPublish"] is False
    assert claims_none["video"]["canPublishSources"] == []

    host = build_livekit_join_info(
        settings,
        "1234567890",
        "host-1:1",
        "Host",
        is_host=True,
        allow_unmute=False,
        allow_video=False,
        allow_screen_share=False,
    )
    claims_host = jwt.decode(host.token, options={"verify_signature": False})
    assert claims_host["video"]["canPublish"] is True
    assert "canPublishSources" not in claims_host["video"]
    assert claims_host["video"]["roomAdmin"] is False


class _FakeRoomAPI:
    def __init__(self, participants):
        self._participants = participants
        self.updates = []
        self.mutes = []

    async def list_participants(self, _req):
        return SimpleNamespace(participants=self._participants)

    async def update_participant(self, req):
        self.updates.append(req)

    async def mute_published_track(self, req):
        self.mutes.append(req)


class _FakeLiveKitClient:
    def __init__(self, participants):
        self.room = _FakeRoomAPI(participants)

    async def aclose(self):
        return None


def test_sync_meeting_media_permissions_updates_and_mutes_non_hosts_only() -> None:
    settings = _livekit_settings()
    host_info = SimpleNamespace(
        identity="host-1:1",
        tracks=[
            SimpleNamespace(sid="TR_h_mic", type=0, source=api.TrackSource.MICROPHONE),
            SimpleNamespace(sid="TR_h_cam", type=1, source=api.TrackSource.CAMERA),
        ],
    )
    guest_info = SimpleNamespace(
        identity="guest-1:2",
        tracks=[
            SimpleNamespace(sid="TR_g_mic", type=0, source=api.TrackSource.MICROPHONE),
            SimpleNamespace(sid="TR_g_cam", type=1, source=api.TrackSource.CAMERA),
            SimpleNamespace(sid="TR_g_scr", type=1, source=api.TrackSource.SCREEN_SHARE),
        ],
    )
    fake_client = _FakeLiveKitClient([host_info, guest_info])

    result = asyncio.run(
        sync_meeting_media_permissions(
            settings,
            "1234567890",
            {"host-1"},
            allow_unmute=False,
            allow_video=True,
            allow_screen_share=False,
            client=fake_client,
        )
    )
    assert result == "removed"
    assert len(fake_client.room.updates) == 1
    upd = fake_client.room.updates[0]
    assert upd.identity == "guest-1:2"
    assert list(upd.permission.can_publish_sources) == [api.TrackSource.CAMERA]

    muted_sids = {m.track_sid for m in fake_client.room.mutes}
    assert muted_sids == {"TR_g_mic", "TR_g_scr"}


def test_patch_settings_mutes_guest_db_and_broadcasts_participant_updated(
    client: TestClient,
) -> None:
    created = client.post(
        "/api/v1/meetings",
        json={"title": "Policy Sync", "host_display_name": "Host"},
        headers={"X-Workspace-Key": "ws-policy-host-0001"},
    ).json()
    code = created["meeting"]["meeting_code"]
    secret = created["host_secret"]

    host = client.post(
        f"/api/v1/meetings/{code}/join",
        json={"display_name": "Host", "client_session_id": "sess-pol-host-01"},
        headers={"X-Host-Secret": secret, "X-Workspace-Key": "ws-policy-host-0001"},
    ).json()
    guest = client.post(
        f"/api/v1/meetings/{code}/join",
        json={
            "display_name": "Guest",
            "client_session_id": "sess-pol-guest-01",
            "initial_muted": False,
            "initial_video_on": True,
        },
        headers={"X-Workspace-Key": "ws-policy-guest-0001"},
    ).json()

    assert guest["participant"]["is_muted"] is False
    assert guest["participant"]["is_video_on"] is True

    res = client.patch(
        f"/api/v1/meetings/{code}/settings",
        json={"allow_unmute": False, "allow_video": False},
        headers={"Authorization": f"Bearer {host['participant_token']}"},
    )
    assert res.status_code == 200
    assert res.json()["allow_unmute"] is False
    assert res.json()["allow_video"] is False

    # Re-joining guest reflects forced muted/video-off state from server policy
    rejoin = client.post(
        f"/api/v1/meetings/{code}/join",
        json={
            "display_name": "Guest",
            "client_session_id": "sess-pol-guest-02",
            "initial_muted": False,
            "initial_video_on": True,
        },
        headers={"X-Workspace-Key": "ws-policy-guest-0002"},
    ).json()
    assert rejoin["participant"]["is_muted"] is True
    assert rejoin["participant"]["is_video_on"] is False
