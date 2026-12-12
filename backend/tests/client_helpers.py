"""Shared TestClient that mirrors the frontend's join request defaults."""

import secrets
from typing import Any

from fastapi.testclient import TestClient


class JoinDefaultsTestClient(TestClient):
    """TestClient that mirrors the real frontend on POST /join.

    The frontend always sends a fresh join_attempt_id and a tab-scoped initial_join_secret. Tests
    that do not care about idempotency get fresh random values; tests that do (replay, races)
    set them explicitly, and explicit values are never overwritten.
    """

    def post(self, url: Any, *args: Any, **kwargs: Any) -> Any:  # type: ignore[override]
        body = kwargs.get("json")
        if str(url).endswith("/join") and isinstance(body, dict):
            body = dict(body)
            body.setdefault("join_attempt_id", secrets.token_urlsafe(16))
            body.setdefault("initial_join_secret", secrets.token_urlsafe(32))
            kwargs["json"] = body
        return super().post(url, *args, **kwargs)
