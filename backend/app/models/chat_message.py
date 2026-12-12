"""ChatMessage ORM model for persisted public and private in-meeting chat."""

from datetime import datetime
import uuid

from sqlalchemy import DateTime, ForeignKey, Index, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base
from app.models.meeting import utc_now


class ChatMessage(Base):
    """Persisted public ('Everyone') or private (1-to-1) in-meeting chat message."""

    __tablename__ = "chat_messages"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid.uuid4()))
    meeting_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("meetings.id", ondelete="CASCADE"), nullable=False
    )
    sender_participant_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("participants.id", ondelete="CASCADE"), nullable=False
    )
    recipient_participant_id: Mapped[str | None] = mapped_column(
        String(36), ForeignKey("participants.id", ondelete="CASCADE"), nullable=True
    )
    content: Mapped[str] = mapped_column(Text, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, default=utc_now)

    __table_args__ = (
        Index("ix_chat_messages_meeting_created", "meeting_id", "created_at"),
        Index(
            "ix_chat_messages_meeting_pair",
            "meeting_id",
            "sender_participant_id",
            "recipient_participant_id",
        ),
    )
