"""Issue 3: X-Workspace-Key is required on join; it identifies a browser profile, not a person."""

from fastapi.testclient import TestClient
import pytest


def _meeting(client: TestClient) -> tuple[str, str]:
    created = client.post("/api/v1/meetings", json={"host_display_name": "Host"}).json()
    return created["meeting"]["meeting_code"], created["host_secret"]


def _join(client: TestClient, code: str, sid: str, key: str | None, host_secret: str | None = None):
    # Always override the test client's default key; an empty value counts as missing.
    headers = {"X-Workspace-Key": key or ""}
    if host_secret:
        headers["X-Host-Secret"] = host_secret
    return client.post(
        f"/api/v1/meetings/{code}/join",
        json={"display_name": "Guest", "client_session_id": sid},
        headers=headers,
    )


@pytest.mark.parametrize("key", [None, "", "   ", "too-short"])
def test_join_without_a_valid_workspace_key_is_rejected_not_silently_allowed(client: TestClient, key) -> None:
    code, _ = _meeting(client)
    res = _join(client, code, "sess-wk-missing", key)
    assert res.status_code == 401
    assert res.json()["detail"]["code"] == "WORKSPACE_KEY_REQUIRED"


def test_host_join_also_requires_a_workspace_key(client: TestClient) -> None:
    code, host_secret = _meeting(client)
    assert _join(client, code, "sess-wk-host-01", None, host_secret=host_secret).status_code == 401
    assert _join(client, code, "sess-wk-host-01", "host-browser-profile-key-1", host_secret=host_secret).status_code == 200


def test_guest_invite_join_works_with_any_browser_profile_key(client: TestClient) -> None:
    code, _ = _meeting(client)
    assert _join(client, code, "sess-wk-guest-1", "first-guest-profile-key-01").status_code == 200
    assert _join(client, code, "sess-wk-guest-2", "second-guest-profile-key-2").status_code == 200


def test_removed_browser_profile_cannot_rejoin_but_a_new_profile_can(client: TestClient) -> None:
    """Documents the limitation: removal binds to the browser profile key, not to a person."""
    code, host_secret = _meeting(client)
    guest = _join(client, code, "sess-wk-rm-0001", "removed-guest-profile-key-1").json()
    removed = client.post(
        f"/api/v1/meetings/{code}/participants/{guest['participant']['id']}/remove",
        headers={"X-Host-Secret": host_secret},
    )
    assert removed.status_code == 200

    same_profile = _join(client, code, "sess-wk-rm-0002", "removed-guest-profile-key-1")
    assert same_profile.status_code == 403
    assert same_profile.json()["detail"]["code"] == "PARTICIPANT_REMOVED"

    # Private window / other browser / regenerated key: a different profile key gets in.
    other_profile = _join(client, code, "sess-wk-rm-0003", "fresh-private-window-key-01")
    assert other_profile.status_code == 200
