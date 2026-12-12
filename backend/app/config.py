"""Application configuration loaded from environment variables."""

from functools import lru_cache
import hashlib
import hmac
import logging
import secrets

from fastapi import Request
from pydantic import field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


logger = logging.getLogger(__name__)

PRODUCTION_ENVS = {"production", "prod"}
MIN_SESSION_SECRET_LENGTH = 32
_WEAK_SECRET_MARKERS = ("changeme", "change-me", "secret", "password", "example", "placeholder")


class InsecureConfigurationError(ValueError):
    """Raised at startup when a production deployment is missing or has a weak secret."""


def _session_secret_weakness(value: str) -> str | None:
    """Return why a session secret is unacceptable for production, or None if it is acceptable."""
    if len(value) < MIN_SESSION_SECRET_LENGTH:
        return f"must be at least {MIN_SESSION_SECRET_LENGTH} characters"
    if len(set(value)) < 10:
        return "has too few distinct characters"
    lowered = value.lower()
    if any(marker in lowered for marker in _WEAK_SECRET_MARKERS):
        return "looks like a placeholder value"
    return None


class Settings(BaseSettings):
    """Typed backend configuration."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    database_url: str = "sqlite:///./app.db"
    allowed_origins: str = "http://localhost:3000"
    app_base_url: str = "http://localhost:3000"
    host_auth_pepper: str = ""

    livekit_url: str = ""
    livekit_api_key: str = ""
    livekit_api_secret: str = ""
    # Short-lived media tokens: LiveKit refreshes tokens for connected participants, so this only
    # bounds how long a leaked/retained token can be used to open a NEW connection. Established
    # connections are policed by the webhook and the reconciliation sweep.
    livekit_token_ttl_minutes: int = 15

    # "development" (default) or "production". Production refuses to start without strong secrets.
    app_env: str = "development"
    # Server key for deterministic join-result derivation (idempotent retries). Every backend
    # instance MUST use the same value; see docs in app/services/session_tokens.py.
    session_token_secret: str = ""
    # How long an identical retry (same proof + join_attempt_id) returns the same join result.
    join_replay_window_seconds: int = 60
    # How long an existing media connection stays authorized after its WebSocket drops.
    media_reconnect_grace_seconds: int = 120
    # Best-effort interval of the LiveKit reconciliation sweep (0 disables it). Not a deadline.
    livekit_reconcile_interval_seconds: int = 30
    # Default maximum duration (minutes) for active meetings before automatic end (0 disables it).
    default_meeting_max_duration_minutes: int = 30
    # How often (seconds) to sweep for active meetings exceeding the max duration (0 disables it).
    meeting_expiry_sweep_interval_seconds: int = 30

    @field_validator("allowed_origins")
    @classmethod
    def _strip_origins(cls, value: str) -> str:
        return value.strip()

    @property
    def is_production(self) -> bool:
        """Return True when running with production security requirements."""
        return self.app_env.strip().lower() in PRODUCTION_ENVS

    @model_validator(mode="after")
    def _validate_session_secret(self) -> "Settings":
        secret = self.session_token_secret.strip()
        if self.is_production:
            if not secret:
                raise InsecureConfigurationError(
                    "SESSION_TOKEN_SECRET is required when APP_ENV=production."
                )
            weakness = _session_secret_weakness(secret)
            if weakness:
                raise InsecureConfigurationError(f"SESSION_TOKEN_SECRET {weakness}.")
            if secret in {self.livekit_api_secret.strip(), self.host_auth_pepper.strip()}:
                raise InsecureConfigurationError(
                    "SESSION_TOKEN_SECRET must not reuse another configured secret."
                )
        elif not secret:
            # Development only: a temporary per-process secret. Idempotent join retries then do not
            # survive a restart and do not work across multiple backend processes.
            secret = secrets.token_urlsafe(48)
            logger.warning(
                "SESSION_TOKEN_SECRET is not set; using a temporary random secret (development only)."
            )
        object.__setattr__(self, "session_token_secret", secret)
        return self

    @property
    def session_secret_fingerprint(self) -> str:
        """Non-secret fingerprint so operators can confirm all instances share one secret."""
        digest = hmac.new(
            self.session_token_secret.encode("utf-8"), b"velomeet-fingerprint", hashlib.sha256
        )
        return digest.hexdigest()[:12]

    @property
    def cors_origins(self) -> list[str]:
        """Return parsed list of allowed CORS origins."""
        return [o.strip() for o in self.allowed_origins.split(",") if o.strip()]

    @property
    def livekit_configured(self) -> bool:
        """Return True only when all LiveKit Cloud credentials are non-empty."""
        return bool(
            self.livekit_url.strip()
            and self.livekit_api_key.strip()
            and self.livekit_api_secret.strip()
        )


@lru_cache
def get_settings() -> Settings:
    """Return cached application settings instance."""
    return Settings()


def get_app_settings(request: Request) -> Settings:
    """FastAPI dependency returning the app instance's configured Settings."""
    return request.app.state.settings
