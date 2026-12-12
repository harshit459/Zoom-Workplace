"""Server-enforced public and private in-meeting chat service."""

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.models.chat_message import ChatMessage
from app.models.meeting import Meeting, utc_now
from app.models.participant import Participant
from app.schemas.meeting import ChatMessagePublic
from app.services.errors import ApiError


def _serialize_message(
    msg: ChatMessage,
    participants_by_id: dict[str, Participant],
) -> ChatMessagePublic:
    sender = participants_by_id.get(msg.sender_participant_id)
    recipient = (
        participants_by_id.get(msg.recipient_participant_id)
        if msg.recipient_participant_id
        else None
    )
    return ChatMessagePublic(
        id=msg.id,
        meeting_id=msg.meeting_id,
        sender_id=msg.sender_participant_id,
        sender_name=sender.display_name if sender else "Participant",
        sender_is_host=bool(sender.is_host) if sender else False,
        recipient_id=msg.recipient_participant_id,
        recipient_name=recipient.display_name if recipient else None,
        content=msg.content,
        created_at=msg.created_at,
    )


def create_chat_message(
    db: Session,
    meeting: Meeting,
    sender: Participant,
    recipient_id: str | None,
    raw_content: str,
) -> ChatMessagePublic:
    """Validate chat permissions, persist message, and return public representation."""
    if meeting.status != "active":
        raise ApiError(409, "MEETING_NOT_ACTIVE", "Chat is only available in active meetings.")
    if sender.meeting_id != meeting.id or sender.status != "joined":
        raise ApiError(403, "FORBIDDEN_CHAT", "Only joined participants can send chat messages.")

    cleaned = raw_content.strip()
    if not cleaned:
        raise ApiError(400, "EMPTY_MESSAGE", "Message content cannot be blank.")
    if len(cleaned) > 2000:
        raise ApiError(400, "MESSAGE_TOO_LONG", "Message cannot exceed 2000 characters.")

    normalized_recipient_id = recipient_id.strip() if isinstance(recipient_id, str) and recipient_id.strip() else None

    recipient: Participant | None = None
    if normalized_recipient_id is not None:
        if normalized_recipient_id == sender.id:
            raise ApiError(400, "INVALID_RECIPIENT", "Cannot send a direct message to yourself.")
        recipient = db.scalar(
            select(Participant).where(
                Participant.id == normalized_recipient_id,
                Participant.meeting_id == meeting.id,
                Participant.status == "joined",
            )
        )
        if not recipient:
            raise ApiError(
                404,
                "RECIPIENT_NOT_FOUND",
                "Recipient is not an active participant in this meeting.",
            )

    # Enforce host-configured chat permissions for non-host participants
    if not sender.is_host:
        perm = meeting.chat_permission
        if perm == "no_one":
            raise ApiError(403, "CHAT_DISABLED", "Chat is disabled by the host.")
        if perm == "host_only":
            if recipient is None or not recipient.is_host:
                raise ApiError(
                    403,
                    "CHAT_HOST_ONLY",
                    "Participants can only send chat messages to the host.",
                )
        elif perm == "everyone":
            if recipient is not None:
                raise ApiError(
                    403,
                    "DIRECT_CHAT_DISABLED",
                    "Direct messages are disabled by the host.",
                )

    now = utc_now()
    msg = ChatMessage(
        meeting_id=meeting.id,
        sender_participant_id=sender.id,
        recipient_participant_id=recipient.id if recipient else None,
        content=cleaned,
        created_at=now,
    )
    db.add(msg)
    meeting.last_activity_at = now
    meeting.updated_at = now
    db.commit()
    db.refresh(msg)

    participants_by_id = {sender.id: sender}
    if recipient:
        participants_by_id[recipient.id] = recipient
    return _serialize_message(msg, participants_by_id)


def list_authorized_chat_history(
    db: Session,
    meeting_id: str,
    participant_id: str,
) -> list[ChatMessagePublic]:
    """Return ONLY public messages and private messages where participant_id is sender or recipient.

    The host never sees private messages exchanged between two guests.
    """
    messages = db.scalars(
        select(ChatMessage)
        .where(
            ChatMessage.meeting_id == meeting_id,
            or_(
                ChatMessage.recipient_participant_id.is_(None),
                ChatMessage.sender_participant_id == participant_id,
                ChatMessage.recipient_participant_id == participant_id,
            ),
        )
        .order_by(ChatMessage.created_at.asc())
    ).all()

    if not messages:
        return []

    participant_ids = set()
    for m in messages:
        participant_ids.add(m.sender_participant_id)
        if m.recipient_participant_id:
            participant_ids.add(m.recipient_participant_id)

    participants = db.scalars(
        select(Participant).where(Participant.id.in_(participant_ids))
    ).all()
    participants_by_id = {p.id: p for p in participants}

    return [_serialize_message(m, participants_by_id) for m in messages]
