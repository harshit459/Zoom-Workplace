"""Pydantic v2 request and response schemas for meetings and participants."""

from datetime import datetime, timezone
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


def _ensure_utc_iso(dt: datetime | None) -> datetime | None:
    if dt is None:
        return None
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


class CreateInstantMeetingRequest(BaseModel):
    """Payload to create an instant meeting."""

    title: str | None = Field(default=None, max_length=120)
    host_display_name: str = Field(..., min_length=1, max_length=60)

    @field_validator("host_display_name")
    @classmethod
    def _validate_host_name(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("host_display_name cannot be blank")
        return cleaned

    @field_validator("title")
    @classmethod
    def _validate_title(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class ScheduleMeetingRequest(BaseModel):
    """Payload to schedule a future meeting."""

    title: str = Field(..., min_length=1, max_length=120)
    description: str | None = Field(default=None, max_length=1000)
    host_display_name: str = Field(..., min_length=1, max_length=60)
    scheduled_start_at: datetime
    duration_minutes: int = Field(default=30, ge=15, le=480)

    @field_validator("title", "host_display_name")
    @classmethod
    def _validate_non_blank(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Field cannot be blank")
        return cleaned

    @field_validator("description")
    @classmethod
    def _validate_description(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None

    @field_validator("scheduled_start_at")
    @classmethod
    def _normalize_start(cls, value: datetime) -> datetime:
        if value.tzinfo is None:
            return value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc)


class JoinMeetingRequest(BaseModel):
    """Payload to join an existing meeting."""

    display_name: str = Field(..., min_length=1, max_length=60)
    client_session_id: str = Field(..., min_length=8, max_length=64)
    initial_muted: bool = False
    initial_video_on: bool = True
    # Proof of possession required to reclaim an existing participant for this client_session_id.
    rejoin_token: str | None = Field(default=None, max_length=128)

    @field_validator("display_name", "client_session_id")
    @classmethod
    def _validate_non_blank(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Field cannot be blank")
        return cleaned

    @field_validator("rejoin_token")
    @classmethod
    def _normalize_rejoin_token(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        return cleaned or None


class MeetingSummary(BaseModel):
    """Public meeting summary (never includes host_secret_hash)."""

    model_config = ConfigDict(from_attributes=True)

    id: str
    meeting_code: str
    invite_token: str
    invite_url: str
    title: str
    description: str | None
    meeting_type: Literal["instant", "scheduled"]
    status: Literal["scheduled", "active", "ended", "expired", "cancelled"]
    host_display_name: str
    scheduled_start_at: datetime | None
    duration_minutes: int
    started_at: datetime | None
    ended_at: datetime | None
    last_activity_at: datetime
    created_at: datetime
    participant_count: int = 0

    @field_validator(
        "scheduled_start_at",
        "started_at",
        "ended_at",
        "last_activity_at",
        "created_at",
        mode="before",
    )
    @classmethod
    def _utc_timestamps(cls, value: datetime | None) -> datetime | None:
        return _ensure_utc_iso(value)


class CreateMeetingResponse(BaseModel):
    """Response returned once upon creating or scheduling a meeting."""

    meeting: MeetingSummary
    host_secret: str


class MeetingListResponse(BaseModel):
    """Dashboard meeting list split into upcoming and recent."""

    upcoming: list[MeetingSummary]
    recent: list[MeetingSummary]


class MeetingLookupResponse(BaseModel):
    """Pre-join validation response for a meeting."""

    id: str
    meeting_code: str
    invite_token: str
    title: str
    description: str | None
    meeting_type: Literal["instant", "scheduled"]
    status: Literal["scheduled", "active", "ended", "expired", "cancelled"]
    host_display_name: str
    scheduled_start_at: datetime | None
    duration_minutes: int
    participant_count: int
    can_join: bool
    join_blocked_reason: str | None = None


class ParticipantPublic(BaseModel):
    """Public participant representation (excludes token hashes)."""

    model_config = ConfigDict(from_attributes=True)

    id: str
    display_name: str
    is_host: bool
    is_muted: bool
    is_video_on: bool


class LiveKitJoinInfo(BaseModel):
    """LiveKit connection details (disabled in Milestone 1)."""

    enabled: bool = False
    url: str | None = None
    token: str | None = None


class JoinMeetingResponse(BaseModel):
    """Response returned when a participant joins a meeting."""

    meeting: MeetingSummary
    participant: ParticipantPublic
    participant_token: str
    # Issued only when a new rejoin credential was minted; null means "keep the one you hold".
    rejoin_token: str | None = None
    livekit: LiveKitJoinInfo
    participants: list[ParticipantPublic]


class CancelMeetingResponse(BaseModel):
    """Response returned when a scheduled meeting is cancelled."""

    status: Literal["cancelled"]
