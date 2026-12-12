"""Signed LiveKit webhook receiver that enforces meeting lifecycle on the media layer.

Configure this endpoint in the LiveKit Cloud project (Settings -> Webhooks) as
``https://<backend>/api/v1/livekit/webhook``. LiveKit signs each request with the project's
API key/secret; unsigned or tampered requests are rejected with 401.
"""

import logging

from fastapi import APIRouter, Depends, Header, Request
from sqlalchemy.orm import Session

from app.config import Settings, get_app_settings
from app.database import get_db
from app.services.errors import ApiError
from app.services.livekit_service import (
    LiveKitWebhookError,
    delete_livekit_room,
    parse_livekit_webhook,
    remove_livekit_participant,
)
from app.services.media_enforcement import decide_enforcement_action

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/v1/livekit", tags=["livekit"])


@router.post("/webhook")
async def livekit_webhook(
    request: Request,
    authorization: str | None = Header(default=None, alias="Authorization"),
    db: Session = Depends(get_db),
    settings: Settings = Depends(get_app_settings),
) -> dict[str, str]:
    """Verify a LiveKit webhook and evict media sessions the backend no longer authorizes."""
    if not settings.livekit_configured:
        raise ApiError(503, "LIVEKIT_NOT_CONFIGURED", "LiveKit is not configured on this server.")

    body = (await request.body()).decode("utf-8")
    try:
        event = parse_livekit_webhook(settings, body, authorization)
    except LiveKitWebhookError:
        raise ApiError(401, "WEBHOOK_SIGNATURE_INVALID", "Invalid LiveKit webhook signature.")

    room_name = event.room.name if event.HasField("room") else ""
    identity = event.participant.identity if event.HasField("participant") else None

    action = decide_enforcement_action(db, event.event, room_name, identity)
    if action == "delete_room":
        logger.info("LiveKit webhook: deleting unauthorized room=%s (event=%s)", room_name, event.event)
        await delete_livekit_room(settings, room_name)
    elif action == "remove_participant" and identity:
        logger.info(
            "LiveKit webhook: removing unauthorized participant=%s room=%s (event=%s)",
            identity,
            room_name,
            event.event,
        )
        await remove_livekit_participant(settings, room_name, identity)

    return {"action": action}
