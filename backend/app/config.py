"""Application configuration loaded from environment variables."""

from functools import lru_cache

from fastapi import Request
from pydantic import field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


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
    # bounds how long a leaked/retained token can be used to (re)connect. Revocation itself is
    # enforced by the signed LiveKit webhook (see app/routers/livekit_webhook.py).
    livekit_token_ttl_minutes: int = 15

    @field_validator("allowed_origins")
    @classmethod
    def _strip_origins(cls, value: str) -> str:
        return value.strip()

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
