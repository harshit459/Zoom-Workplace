"""Participant ORM model."""

import uuid
from datetime import datetime

from sqlalchemy import Boolean, CheckConstraint, DateTime, ForeignKey, Index, Integer, String, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.database import Base
from app.models.meeting import utc_now


class Participant(Base):
    """Represents a participant session within a meeting."""

    __tablename__ = "participants"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    meeting_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("meetings.id", ondelete="CASCADE"), nullable=False
    )
    user_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    display_name: Mapped[str] = mapped_column(String(60), nullable=False)
    client_session_id: Mapped[str] = mapped_column(String(64), nullable=False)
    participant_token_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    # Server-issued proof-of-possession for reclaiming this row by client_session_id.
    rejoin_token_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    # Hash of the joining browser's persistent workspace key; used to keep removed devices out.
    device_key_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    # Media authorization epoch: incremented on every successful (non-replay) join. LiveKit tokens
    # are issued for identity "<id>:<generation>", so tokens of older generations are never valid.
    session_generation: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    # When the current generation was issued (start of the idempotent-retry window).
    session_issued_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    # Hash of (proof kind, proof, join_attempt_id) of the request that issued the current generation.
    join_replay_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    # When the realtime (WebSocket) connection was lost, or "pending since join" until the first
    # WebSocket authenticates. NULL with status 'joined' means the WebSocket is connected; NULL
    # with status 'left' means an intentional departure (media revoked immediately).
    disconnected_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    is_host: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    status: Mapped[str] = mapped_column(String(16), nullable=False, default="joined")
    is_muted: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    is_video_on: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    hand_raised: Mapped[bool] = mapped_column(
        Boolean, nullable=False, default=False, server_default="0"
    )
    joined_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)
    left_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)

    meeting = relationship("Meeting", back_populates="participants")

    __table_args__ = (
        CheckConstraint(
            "status IN ('waiting', 'joined', 'left', 'removed')",
            name="ck_participants_status",
        ),
        UniqueConstraint("meeting_id", "client_session_id", name="uq_participants_meeting_client"),
        Index("ix_participants_meeting_status", "meeting_id", "status"),
        Index("ix_participants_meeting_device", "meeting_id", "device_key_hash"),
        Index("ix_participants_user_id", "user_id"),
    )
