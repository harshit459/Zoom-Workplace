"""Shared helpers for WebSocket tests using first-message authentication."""

from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

from fastapi.testclient import TestClient


@contextmanager
def ws_connect(
    client: TestClient,
    code: str,
    token: str | None,
    client_session_id: str | None = None,
) -> Iterator[Any]:
    """Open /ws/meetings/{code} and authenticate via the first frame (never via the URL).

    The server accepts the socket before authenticating, so auth failures surface as a
    WebSocketDisconnect on the first receive rather than on connect.
    """
    with client.websocket_connect(f"/ws/meetings/{code}") as ws:
        payload: dict[str, str] = {}
        if token is not None:
            payload["token"] = token
        if client_session_id is not None:
            payload["client_session_id"] = client_session_id
        ws.send_json({"type": "auth", "payload": payload})
        yield ws
