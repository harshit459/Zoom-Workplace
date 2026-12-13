"""Meeting ORM model."""

from datetime import datetime, timezone
import uuid

from sqlalchemy import Boolean, CheckConstraint, DateTime, ForeignKey, Index, Integer, String, Text
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base


def utc_now() -> datetime:
    """Return current timezone-aware UTC datetime."""
    return datetime.now(timezone.utc)


class Meeting(Base):
    """Represents an instant or scheduled video meeting."""

    __tablename__ = "meetings"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    meeting_code: Mapped[str] = mapped_column(String(12), nullable=False, unique=True)
    invite_token: Mapped[str] = mapped_column(String(32), nullable=False, unique=True)
    title: Mapped[str] = mapped_column(String(120), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    meeting_type: Mapped[str] = mapped_column(String(16), nullable=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False)
    host_display_name: Mapped[str] = mapped_column(String(60), nullable=False)
    host_secret_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    owner_workspace_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    owner_user_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    scheduled_start_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    duration_minutes: Mapped[int] = mapped_column(Integer, nullable=False, default=60)
    started_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    ended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # Set once the reconciliation sweep has confirmed that no LiveKit room exists for this
    # inactive meeting (and no unexpired media token can recreate it). NULL keeps it eligible.
    media_room_closed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # Host-controlled room security & participant permission policies (enforced server-side)
    is_locked: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default="0")
    waiting_room_enabled: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    chat_permission: Mapped[str] = mapped_column(
        String(32), nullable=False, default="everyone_and_direct", server_default="everyone_and_direct"
    )
    allow_screen_share: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="1"
    )
    allow_reactions: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="1"
    )
    allow_unmute: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="1"
    )
    allow_video: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="1"
    )
    allow_rename: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=True, server_default="1"
    )
    last_activity_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, default=utc_now, onupdate=utc_now
    )

    participants = relationship(
        "Participant",
        back_populates="meeting",
        cascade="all, delete-orphan",
        passive_deletes=True,
    )

    __table_args__ = (
        CheckConstraint("meeting_type IN ('instant', 'scheduled')", name="ck_meetings_meeting_type"),
        CheckConstraint(
            "status IN ('scheduled', 'active', 'ended', 'expired', 'cancelled')",
            name="ck_meetings_status",
        ),
        CheckConstraint("duration_minutes BETWEEN 15 AND 480", name="ck_meetings_duration_minutes"),
        CheckConstraint(
            "meeting_type != 'scheduled' OR scheduled_start_at IS NOT NULL",
            name="ck_meetings_scheduled_requires_start",
        ),
        CheckConstraint(
            "length(meeting_code) = 10 AND meeting_code NOT GLOB '*[^0-9]*'",
            name="ck_meetings_meeting_code_10_digits",
        ),
        CheckConstraint(
            "chat_permission IN ('no_one', 'host_only', 'everyone', 'everyone_and_direct')",
            name="ck_meetings_chat_permission",
        ),
        Index("ix_meetings_status_scheduled_start", "status", "scheduled_start_at"),
        Index("ix_meetings_owner_workspace", "owner_workspace_hash"),
        Index("ix_meetings_owner_user", "owner_user_id"),
    )
