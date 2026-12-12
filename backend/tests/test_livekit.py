"""Milestone 2 LiveKit JWT service tests (using local verification, no LiveKit Cloud needed)."""

from pathlib import Path

from fastapi.testclient import TestClient

from tests.client_helpers import JoinDefaultsTestClient
import jwt

from app.config import Settings
from app.main import create_app


def test_livekit_disabled_gracefully_when_unconfigured(client: TestClient) -> None:
    health = client.get("/health").json()
    assert health["livekit_configured"] is False

    created = client.post("/api/v1/meetings", json={"host_display_name": "Host"}).json()
    code = created["meeting"]["meeting_code"]

    joined = client.post(
        f"/api/v1/meetings/{code}/join",
        json={"display_name": "Guest", "client_session_id": "sess-lk-001"},
    )
    assert joined.status_code == 200
    assert joined.json()["livekit"] == {"enabled": False, "url": None, "token": None}


def test_livekit_configured_mints_scoped_jwt_and_never_exposes_secret(tmp_path: Path) -> None:
    api_secret = "super-secret-livekit-signing-key-32chars"
    lk_settings = Settings(
        livekit_reconcile_interval_seconds=0,
        database_url=f"sqlite:///{(tmp_path / 'lk.db').as_posix()}",
        allowed_origins="http://localhost:3000",
        app_base_url="http://localhost:3000",
        host_auth_pepper="pepper",
        livekit_url="wss://demo.livekit.cloud",
        livekit_api_key="APIkey123",
        livekit_api_secret=api_secret,
    )
    lk_app = create_app(lk_settings)

    with JoinDefaultsTestClient(lk_app) as lk_client:
        lk_client.headers.update({"X-Workspace-Key": "lk-workspace-key-000001"})
        health_res = lk_client.get("/health")
        assert health_res.status_code == 200
        assert health_res.json()["livekit_configured"] is True
        assert api_secret not in health_res.text

        created = lk_client.post("/api/v1/meetings", json={"host_display_name": "Host"}).json()
        code = created["meeting"]["meeting_code"]
        host_secret = created["host_secret"]

        # Host join -> roomAdmin=True
        host_join = lk_client.post(
            f"/api/v1/meetings/{code}/join",
            headers={"X-Host-Secret": host_secret},
            json={"display_name": "Host User", "client_session_id": "sess-lk-host"},
        )
        assert host_join.status_code == 200
        assert api_secret not in host_join.text
        host_data = host_join.json()
        assert host_data["livekit"]["enabled"] is True
        assert host_data["livekit"]["url"] == "wss://demo.livekit.cloud"

        host_claims = jwt.decode(
            host_data["livekit"]["token"],
            api_secret,
            algorithms=["HS256"],
        )
        # Generation-specific identity: "<participant_id>:<generation>" (first join = generation 1).
        assert host_claims["sub"] == f'{host_data["participant"]["id"]}:1'
        assert host_claims["name"] == "Host User"
        assert host_claims["video"]["room"] == code
        assert host_claims["video"]["roomJoin"] is True
        assert host_claims["video"].get("roomAdmin", False) is False

        # Guest join -> roomAdmin=False
        guest_join = lk_client.post(
            f"/api/v1/meetings/{code}/join",
            json={"display_name": "Guest User", "client_session_id": "sess-lk-guest"},
        )
        assert guest_join.status_code == 200
        assert api_secret not in guest_join.text
        guest_data = guest_join.json()
        guest_claims = jwt.decode(
            guest_data["livekit"]["token"],
            api_secret,
            algorithms=["HS256"],
        )
        assert guest_claims["sub"] == f'{guest_data["participant"]["id"]}:1'
        assert guest_claims["video"]["room"] == code
        assert guest_claims["video"]["roomJoin"] is True
        assert guest_claims["video"].get("roomAdmin", False) is False

        # Non-existent meeting cannot obtain LiveKit token
        bad_join = lk_client.post(
            "/api/v1/meetings/0000000000/join",
            json={"display_name": "Intruder", "client_session_id": "sess-bad"},
        )
        assert bad_join.status_code == 404
        assert "livekit" not in bad_join.json()
