"""LiveKit Cloud JWT minting and optional server-side room/track controls."""

from datetime import timedelta
import logging

from livekit import api

from app.config import Settings
from app.schemas.meeting import LiveKitJoinInfo

logger = logging.getLogger(__name__)


def build_livekit_join_info(
    settings: Settings,
    meeting_code: str,
    participant_id: str,
    display_name: str,
    is_host: bool,  # Kept in signature for audit/logging; never grants room_admin to browser JWTs
) -> LiveKitJoinInfo:
    """Mint a short-lived LiveKit participant JWT when LiveKit credentials are configured.

    Browser-issued participant tokens never receive room_admin privileges; host authority is
    enforced strictly by FastAPI using server-side LiveKit API credentials.
    """
    if not settings.livekit_configured:
        return LiveKitJoinInfo(enabled=False, url=None, token=None)

    grants = api.VideoGrants(
        room_join=True,
        room=meeting_code,
        can_publish=True,
        can_subscribe=True,
        can_publish_data=True,
        room_admin=False,
    )

    jwt_token = (
        api.AccessToken(settings.livekit_api_key, settings.livekit_api_secret)
        .with_identity(participant_id)
        .with_name(display_name)
        .with_ttl(timedelta(hours=2))
        .with_grants(grants)
        .to_jwt()
    )

    logger.debug(
        "Issued LiveKit token for meeting=%s participant=%s is_host=%s",
        meeting_code,
        participant_id,
        is_host,
    )

    return LiveKitJoinInfo(
        enabled=True,
        url=settings.livekit_url.strip(),
        token=jwt_token,
    )


async def mute_livekit_participant_audio(
    settings: Settings,
    meeting_code: str,
    participant_id: str,
) -> None:
    """Best-effort server-side mute of published audio tracks when LiveKit Cloud is configured."""
    if not settings.livekit_configured:
        return

    lk_api = api.LiveKitAPI(
        url=settings.livekit_url.strip(),
        api_key=settings.livekit_api_key.strip(),
        api_secret=settings.livekit_api_secret.strip(),
    )
    try:
        info = await lk_api.room.get_participant(
            api.RoomParticipantIdentity(room=meeting_code, identity=participant_id)
        )
        for track in getattr(info, "tracks", []):
            # TrackType.AUDIO == 0 in LiveKit protobuf
            if getattr(track, "type", None) == 0 and getattr(track, "sid", None):
                await lk_api.room.mute_published_track(
                    api.MuteRoomTrackRequest(
                        room=meeting_code,
                        identity=participant_id,
                        track_sid=track.sid,
                        muted=True,
                    )
                )
    except Exception:
        logger.warning(
            "Failed to mute LiveKit audio tracks for participant=%s room=%s",
            participant_id,
            meeting_code,
        )
    finally:
        await lk_api.aclose()


async def remove_livekit_participant(
    settings: Settings,
    meeting_code: str,
    participant_id: str,
) -> None:
    """Best-effort server-side LiveKit participant removal when configured."""
    if not settings.livekit_configured:
        return

    lk_api = api.LiveKitAPI(
        url=settings.livekit_url.strip(),
        api_key=settings.livekit_api_key.strip(),
        api_secret=settings.livekit_api_secret.strip(),
    )
    try:
        await lk_api.room.remove_participant(
            api.RoomParticipantIdentity(room=meeting_code, identity=participant_id)
        )
    except Exception:
        logger.warning(
            "Failed to remove participant=%s from LiveKit room=%s",
            participant_id,
            meeting_code,
        )
    finally:
        await lk_api.aclose()


async def delete_livekit_room(settings: Settings, meeting_code: str) -> None:
    """Best-effort server-side LiveKit room closure when configured."""
    if not settings.livekit_configured:
        return

    lk_api = api.LiveKitAPI(
        url=settings.livekit_url.strip(),
        api_key=settings.livekit_api_key.strip(),
        api_secret=settings.livekit_api_secret.strip(),
    )
    try:
        await lk_api.room.delete_room(api.DeleteRoomRequest(room=meeting_code))
    except Exception:
        logger.warning("Failed to delete LiveKit room=%s", meeting_code)
    finally:
        await lk_api.aclose()
