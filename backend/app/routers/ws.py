"""WebSocket endpoint for real-time meeting room state and host controls."""

import asyncio
from datetime import timedelta
import logging
from typing import Any
import uuid

from fastapi import APIRouter, WebSocket, WebSocketDisconnect
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.config import Settings
from app.models.meeting import Meeting, utc_now
from app.models.participant import Participant
from app.realtime.room_manager import RoomManager
from app.schemas.meeting import ParticipantPublic
from app.services import chat_service, host_service, meeting_service
from app.services.errors import ApiError
from app.services.livekit_service import (
    delete_livekit_room,
    mute_livekit_participant_audio,
    remove_livekit_participant,
)
from app.services.meeting_service import (
    _to_meeting_summary,
    as_utc,
    hash_secret,
    normalize_meeting_code,
)

logger = logging.getLogger(__name__)

router = APIRouter(tags=["websocket"])


def _touch_activity_if_needed(db: Session, meeting: Meeting, participant: Participant) -> None:
    now = utc_now()
    participant.last_seen_at = now
    last_act = as_utc(meeting.last_activity_at)
    if last_act is None or (now - last_act) >= timedelta(seconds=60):
        meeting.last_activity_at = now
        meeting.updated_at = now
    db.commit()


def _verify_ws_host(db: Session, meeting_id: str, participant_id: str) -> Participant | None:
    participant = db.scalar(
        select(Participant).where(
            Participant.id == participant_id,
            Participant.meeting_id == meeting_id,
            Participant.status == "joined",
            Participant.is_host.is_(True),
        )
    )
    return participant


def _revalidate_ws_session(
    db: Session,
    meeting_id: str,
    participant_id: str,
    token_hash: str,
) -> tuple[int, str] | None:
    """Revalidate meeting & participant token hash before handling every incoming WS event.

    Returns None when valid, or (close_code, close_reason) when invalid/stale/ended.
    """
    meeting = db.scalar(select(Meeting).where(Meeting.id == meeting_id))
    if not meeting or meeting.status in ("ended", "expired", "cancelled"):
        return (4010, "Meeting ended")
    if meeting.status != "active":
        return (4001, "Unauthorized")

    participant = db.scalar(
        select(Participant).where(
            Participant.id == participant_id,
            Participant.meeting_id == meeting_id,
        )
    )
    if not participant or participant.status == "removed":
        return (4003, "Participant removed")
    if participant.status not in ("joined", "waiting") or participant.participant_token_hash != token_hash:
        return (4001, "Unauthorized")

    return None


WS_AUTH_TIMEOUT_SECONDS = 10.0


async def _receive_auth_message(websocket: WebSocket) -> tuple[str | None, str | None]:
    """Wait for the first client frame, which must be {"type": "auth", "payload": {"token": ...}}.

    Credentials travel in the message body instead of the URL so they never appear in proxy or
    server access logs. Returns (token, client_session_id); token is None when auth is invalid.
    """
    try:
        message = await asyncio.wait_for(websocket.receive_json(), timeout=WS_AUTH_TIMEOUT_SECONDS)
    except (asyncio.TimeoutError, WebSocketDisconnect, ValueError, KeyError):
        return None, None
    if not isinstance(message, dict) or message.get("type") != "auth":
        return None, None
    payload = message.get("payload")
    if not isinstance(payload, dict):
        return None, None
    token = payload.get("token")
    session_id = payload.get("client_session_id")
    token_str = token.strip() if isinstance(token, str) and token.strip() else None
    session_str = session_id.strip() if isinstance(session_id, str) and session_id.strip() else None
    return token_str, session_str


async def _close_quietly(websocket: WebSocket, code: int, reason: str) -> None:
    try:
        await websocket.close(code=code, reason=reason)
    except Exception:
        pass


@router.websocket("/ws/meetings/{meeting_code}")
async def meeting_websocket(
    websocket: WebSocket,
    meeting_code: str,
) -> None:
    """Authenticate (first-message auth) and manage a participant's real-time WebSocket session."""
    settings: Settings = websocket.app.state.settings
    session_factory = websocket.app.state.session_local
    room_manager: RoomManager = websocket.app.state.room_manager
    normalized_code = normalize_meeting_code(meeting_code)

    await websocket.accept()
    token, client_session_id = await _receive_auth_message(websocket)
    if not token:
        await _close_quietly(websocket, 4001, "Unauthorized")
        return

    token_hash = hash_secret(token, pepper=settings.host_auth_pepper)

    with session_factory() as db:
        meeting = db.scalar(select(Meeting).where(Meeting.meeting_code == normalized_code))
        if not meeting:
            await _close_quietly(websocket, 4001, "Unauthorized")
            return

        if meeting_service.evaluate_meeting_lifecycle(db, meeting):
            db.commit()

        if meeting.status in ("ended", "expired", "cancelled"):
            await _close_quietly(websocket, 4010, "Meeting ended")
            return

        if meeting.status != "active":
            await _close_quietly(websocket, 4001, "Unauthorized")
            return

        participant = db.scalar(
            select(Participant).where(
                Participant.meeting_id == meeting.id,
                Participant.participant_token_hash == token_hash,
            )
        )
        if not participant and client_session_id:
            by_session = db.scalar(
                select(Participant).where(
                    Participant.meeting_id == meeting.id,
                    Participant.client_session_id == client_session_id,
                    Participant.status == "removed",
                )
            )
            if by_session:
                await _close_quietly(websocket, 4003, "Participant removed")
                return

        if not participant:
            await _close_quietly(websocket, 4001, "Unauthorized")
            return

        if participant.status == "removed":
            await _close_quietly(websocket, 4003, "Participant removed")
            return

        if participant.status not in ("joined", "waiting"):
            await _close_quietly(websocket, 4001, "Unauthorized")
            return

        # Realtime connection established: media is authorized without a grace deadline again.
        participant.disconnected_at = None
        participant.last_seen_at = utc_now()
        db.commit()

        meeting_id = meeting.id
        participant_id = participant.id
        participant_status = participant.status
        participant_is_host = participant.is_host
        participant_public = ParticipantPublic.model_validate(participant).model_dump(mode="json")

        meeting_summary_dict = _to_meeting_summary(db, meeting, settings).model_dump(mode="json")

        if participant_status == "waiting":
            host_ids = [
                hp.id
                for hp in db.scalars(
                    select(Participant).where(
                        Participant.meeting_id == meeting.id,
                        Participant.status == "joined",
                        Participant.is_host.is_(True),
                    )
                ).all()
            ]
            room_state_payload = {"meeting": meeting_summary_dict}
        else:
            host_ids = []
            active_participants = db.scalars(
                select(Participant)
                .where(Participant.meeting_id == meeting.id, Participant.status == "joined")
                .order_by(Participant.joined_at.asc())
            ).all()
            chat_history = chat_service.list_authorized_chat_history(db, meeting.id, participant.id)
            room_state_payload = {
                "meeting": meeting_summary_dict,
                "participants": [
                    ParticipantPublic.model_validate(p).model_dump(mode="json")
                    for p in active_participants
                ],
                "raised_hand_ids": [p.id for p in active_participants if p.hand_raised],
                "chat_history": [m.model_dump(mode="json") for m in chat_history],
            }
            if participant_is_host:
                waiting_participants = db.scalars(
                    select(Participant)
                    .where(Participant.meeting_id == meeting.id, Participant.status == "waiting")
                    .order_by(Participant.joined_at.asc())
                ).all()
                room_state_payload["waiting_participants"] = [
                    ParticipantPublic.model_validate(p).model_dump(mode="json")
                    for p in waiting_participants
                ]

    await room_manager.connect(normalized_code, participant_id, websocket)
    if participant_status == "waiting":
        await room_manager.send_personal(websocket, "waiting_room", room_state_payload)
        for hid in host_ids:
            await room_manager.send_to_participant(
                normalized_code,
                hid,
                "participant_waiting",
                {"participant": participant_public},
            )
    else:
        await room_manager.send_personal(websocket, "room_state", room_state_payload)
        await room_manager.broadcast(
            normalized_code,
            "participant_joined",
            {"participant": participant_public},
            exclude_participant_id=participant_id,
        )

    skip_disconnect_cleanup = False
    try:
        while True:
            message = await websocket.receive_json()
            if not isinstance(message, dict):
                continue

            with session_factory() as db:
                failure = _revalidate_ws_session(db, meeting_id, participant_id, token_hash)
            if failure is not None:
                close_code, close_reason = failure
                skip_disconnect_cleanup = True
                await room_manager.disconnect(normalized_code, participant_id, websocket)
                try:
                    await websocket.close(code=close_code, reason=close_reason)
                except Exception:
                    pass
                return

            event_type = message.get("type")
            payload = message.get("payload") or {}
            if not isinstance(payload, dict):
                payload = {}

            if event_type == "ping":
                with session_factory() as db:
                    m = db.scalar(select(Meeting).where(Meeting.id == meeting_id))
                    p = db.scalar(select(Participant).where(Participant.id == participant_id))
                    if m and p and p.status == "joined":
                        _touch_activity_if_needed(db, m, p)
                await room_manager.send_personal(websocket, "pong", {})

            elif event_type == "media_state_update":
                updated_public: dict[str, Any] | None = None
                policy_error: tuple[str, str] | None = None
                with session_factory() as db:
                    m = db.scalar(select(Meeting).where(Meeting.id == meeting_id))
                    p = db.scalar(
                        select(Participant).where(
                            Participant.id == participant_id,
                            Participant.status == "joined",
                        )
                    )
                    if p and m:
                        if "is_muted" in payload:
                            req_muted = bool(payload["is_muted"])
                            if not req_muted and not p.is_host and not m.allow_unmute:
                                p.is_muted = True
                                policy_error = (
                                    "UNMUTE_DISABLED",
                                    "The host has disabled unmuting for participants.",
                                )
                            else:
                                p.is_muted = req_muted
                        if "is_video_on" in payload:
                            req_video = bool(payload["is_video_on"])
                            if req_video and not p.is_host and not m.allow_video:
                                p.is_video_on = False
                                policy_error = (
                                    "VIDEO_DISABLED",
                                    "The host has disabled video for participants.",
                                )
                            else:
                                p.is_video_on = req_video
                        p.last_seen_at = utc_now()
                        db.commit()
                        db.refresh(p)
                        updated_public = ParticipantPublic.model_validate(p).model_dump(mode="json")
                if policy_error is not None:
                    await room_manager.send_personal(
                        websocket,
                        "error",
                        {"code": policy_error[0], "message": policy_error[1]},
                    )
                if updated_public is not None:
                    await room_manager.broadcast(
                        normalized_code,
                        "participant_updated",
                        {"participant": updated_public},
                    )

            elif event_type == "chat_message":
                recipient_id = payload.get("recipient_id")
                content = str(payload.get("content", ""))
                msg_dict: dict[str, Any] | None = None
                err_tuple: tuple[str, str] | None = None
                with session_factory() as db:
                    m = db.scalar(select(Meeting).where(Meeting.id == meeting_id))
                    p = db.scalar(
                        select(Participant).where(
                            Participant.id == participant_id,
                            Participant.status == "joined",
                        )
                    )
                    if m and p:
                        try:
                            created_msg = chat_service.create_chat_message(
                                db,
                                m,
                                p,
                                str(recipient_id) if recipient_id is not None else None,
                                content,
                            )
                            msg_dict = created_msg.model_dump(mode="json")
                        except ApiError as exc:
                            detail = exc.detail if isinstance(exc.detail, dict) else {}
                            err_tuple = (
                                str(detail.get("code", "CHAT_ERROR")),
                                str(detail.get("message", "Unable to send chat message.")),
                            )
                        except Exception:
                            db.rollback()
                            logger.exception("Failed to persist chat message for participant=%s", participant_id)
                            err_tuple = (
                                "CHAT_ERROR",
                                "Unable to send chat message right now. Please try again.",
                            )
                if err_tuple is not None:
                    await room_manager.send_personal(
                        websocket,
                        "error",
                        {"code": err_tuple[0], "message": err_tuple[1]},
                    )
                elif msg_dict is not None:
                    rec_id = msg_dict.get("recipient_id")
                    if rec_id:
                        await room_manager.send_personal(websocket, "chat_message", {"message": msg_dict})
                        await room_manager.send_to_participant(
                            normalized_code, rec_id, "chat_message", {"message": msg_dict}
                        )
                    else:
                        await room_manager.broadcast(
                            normalized_code, "chat_message", {"message": msg_dict}
                        )

            elif event_type == "reaction":
                emoji = str(payload.get("emoji", "")).strip()
                if emoji not in {"👍", "❤️", "😂", "🎉", "👏", "😮"}:
                    await room_manager.send_personal(
                        websocket,
                        "error",
                        {"code": "INVALID_REACTION", "message": "Unsupported reaction emoji."},
                    )
                    continue
                reaction_payload: dict[str, Any] | None = None
                err_tuple = None
                with session_factory() as db:
                    m = db.scalar(select(Meeting).where(Meeting.id == meeting_id))
                    p = db.scalar(
                        select(Participant).where(
                            Participant.id == participant_id,
                            Participant.status == "joined",
                        )
                    )
                    if m and p and m.status == "active":
                        if not p.is_host and not m.allow_reactions:
                            err_tuple = (
                                "REACTIONS_DISABLED",
                                "Reactions are disabled by the host.",
                            )
                        else:
                            reaction_payload = {
                                "id": str(uuid.uuid4()),
                                "sender_id": p.id,
                                "sender_name": p.display_name,
                                "emoji": emoji,
                            }
                if err_tuple is not None:
                    await room_manager.send_personal(
                        websocket,
                        "error",
                        {"code": err_tuple[0], "message": err_tuple[1]},
                    )
                elif reaction_payload is not None:
                    await room_manager.broadcast(normalized_code, "reaction", reaction_payload)

            elif event_type == "rename_participant":
                raw_name = str(payload.get("display_name", "")).strip()
                if not raw_name or len(raw_name) > 60:
                    await room_manager.send_personal(
                        websocket,
                        "error",
                        {
                            "code": "INVALID_DISPLAY_NAME",
                            "message": "Display name must be between 1 and 60 characters.",
                        },
                    )
                    continue
                target_id = str(payload.get("participant_id") or participant_id).strip()
                updated_public = None
                err_tuple = None
                with session_factory() as db:
                    m = db.scalar(select(Meeting).where(Meeting.id == meeting_id))
                    actor = db.scalar(
                        select(Participant).where(
                            Participant.id == participant_id,
                            Participant.status == "joined",
                        )
                    )
                    target = db.scalar(
                        select(Participant).where(
                            Participant.id == target_id,
                            Participant.meeting_id == meeting_id,
                            Participant.status == "joined",
                        )
                    )
                    if not m or not actor or not target:
                        err_tuple = ("PARTICIPANT_NOT_FOUND", "Participant is not active in this meeting.")
                    elif target.id != actor.id and not actor.is_host:
                        err_tuple = ("FORBIDDEN_HOST_ACTION", "Only the host can rename other participants.")
                    elif target.id == actor.id and not actor.is_host and not m.allow_rename:
                        err_tuple = ("RENAME_DISABLED", "The host has disabled renaming for participants.")
                    else:
                        target.display_name = raw_name
                        target.last_seen_at = utc_now()
                        if target.is_host:
                            m.host_display_name = raw_name
                        db.commit()
                        db.refresh(target)
                        updated_public = ParticipantPublic.model_validate(target).model_dump(mode="json")
                if err_tuple is not None:
                    await room_manager.send_personal(
                        websocket,
                        "error",
                        {"code": err_tuple[0], "message": err_tuple[1]},
                    )
                elif updated_public is not None:
                    await room_manager.broadcast(
                        normalized_code,
                        "participant_updated",
                        {"participant": updated_public},
                    )

            elif event_type == "raise_hand":
                raised = bool(payload.get("raised", True))
                hand_updated = False
                with session_factory() as db:
                    p = db.scalar(
                        select(Participant).where(
                            Participant.id == participant_id,
                            Participant.status == "joined",
                        )
                    )
                    if p:
                        p.hand_raised = raised
                        p.last_seen_at = utc_now()
                        db.commit()
                        hand_updated = True
                if hand_updated:
                    await room_manager.broadcast(
                        normalized_code,
                        "hand_state_updated",
                        {"participant_id": participant_id, "hand_raised": raised},
                    )

            elif event_type == "leave_meeting":
                skip_disconnect_cleanup = True
                with session_factory() as db:
                    m = db.scalar(select(Meeting).where(Meeting.id == meeting_id))
                    p = db.scalar(
                        select(Participant).where(
                            Participant.id == participant_id,
                            Participant.status == "joined",
                        )
                    )
                    if p:
                        now = utc_now()
                        p.status = "left"
                        p.left_at = now
                        p.last_seen_at = now
                        # Intentional departure: revoke the session credential and media at once
                        # (no reconnect grace). Rejoining requires REST join with the rejoin token.
                        p.participant_token_hash = None
                        p.disconnected_at = None
                        if m:
                            m.last_activity_at = now
                            m.updated_at = now
                        db.commit()
                await room_manager.disconnect(normalized_code, participant_id, websocket)
                await room_manager.broadcast(
                    normalized_code,
                    "participant_left",
                    {"participant_id": participant_id, "reason": "left"},
                )
                await _close_quietly(websocket, 1000, "Left meeting")
                # A participant who has left must not keep listening via its LiveKit connection.
                # A "failed" result is retried by the reconciliation sweep (media is revoked in DB).
                result = await remove_livekit_participant(settings, normalized_code, participant_id)
                if result == "failed":
                    logger.warning("LiveKit removal after leave pending retry participant=%s", participant_id)
                return

            elif event_type == "host_mute_all":
                muted_list: list[ParticipantPublic] = []
                host_name = ""
                with session_factory() as db:
                    host_p = _verify_ws_host(db, meeting_id, participant_id)
                    m = db.scalar(select(Meeting).where(Meeting.id == meeting_id))
                    if host_p and m and m.status == "active":
                        host_name = host_p.display_name
                        _count, muted_list = host_service.mute_all_participants(db, m)
                if host_name:
                    await room_manager.broadcast(
                        normalized_code,
                        "host_muted_all",
                        {"by_host_name": host_name},
                    )
                    for mp in muted_list:
                        await room_manager.broadcast(
                            normalized_code,
                            "participant_updated",
                            {"participant": mp.model_dump(mode="json")},
                        )
                        await mute_livekit_participant_audio(settings, normalized_code, mp.id)

            elif event_type == "host_mute_participant":
                target_id = str(payload.get("participant_id", "")).strip()
                if not target_id:
                    continue
                muted_public: ParticipantPublic | None = None
                host_name = ""
                with session_factory() as db:
                    host_p = _verify_ws_host(db, meeting_id, participant_id)
                    m = db.scalar(select(Meeting).where(Meeting.id == meeting_id))
                    if host_p and m and m.status == "active":
                        host_name = host_p.display_name
                        try:
                            muted_public = host_service.mute_single_participant(db, m, target_id)
                        except ApiError:
                            muted_public = None
                if muted_public is not None:
                    await room_manager.send_to_participant(
                        normalized_code,
                        target_id,
                        "force_mute",
                        {"by_host_name": host_name},
                    )
                    await room_manager.broadcast(
                        normalized_code,
                        "participant_updated",
                        {"participant": muted_public.model_dump(mode="json")},
                    )
                    await mute_livekit_participant_audio(settings, normalized_code, target_id)

            elif event_type == "host_remove_participant":
                target_id = str(payload.get("participant_id", "")).strip()
                if not target_id:
                    continue
                removed = False
                with session_factory() as db:
                    host_p = _verify_ws_host(db, meeting_id, participant_id)
                    m = db.scalar(select(Meeting).where(Meeting.id == meeting_id))
                    if host_p and m and m.status == "active":
                        try:
                            host_service.remove_single_participant(db, m, target_id)
                            removed = True
                        except ApiError:
                            removed = False
                if removed:
                    await room_manager.send_to_participant(
                        normalized_code,
                        target_id,
                        "kicked",
                        {"reason": "You have been removed by the host."},
                    )
                    await room_manager.close_participant(
                        normalized_code,
                        target_id,
                        code=4003,
                        reason="Participant removed",
                    )
                    await room_manager.broadcast(
                        normalized_code,
                        "participant_left",
                        {"participant_id": target_id, "reason": "removed"},
                    )
                    result = await remove_livekit_participant(settings, normalized_code, target_id)
                    if result == "failed":
                        logger.warning("LiveKit removal pending retry participant=%s", target_id)

            elif event_type == "host_end_meeting":
                ended_at_iso: str | None = None
                with session_factory() as db:
                    host_p = _verify_ws_host(db, meeting_id, participant_id)
                    m = db.scalar(select(Meeting).where(Meeting.id == meeting_id))
                    if host_p and m and m.status == "active":
                        ended_at = host_service.end_active_meeting(db, m)
                        ended_at_iso = ended_at.isoformat().replace("+00:00", "Z")
                if ended_at_iso is not None:
                    await room_manager.broadcast(
                        normalized_code,
                        "meeting_ended",
                        {"ended_at": ended_at_iso},
                    )
                    await room_manager.close_room(
                        normalized_code, code=4010, reason="Meeting ended"
                    )
                    await delete_livekit_room(settings, normalized_code)
                    return

    except WebSocketDisconnect:
        pass
    except Exception:
        logger.exception("Unexpected WebSocket error for participant=%s", participant_id)
    finally:
        if not skip_disconnect_cleanup:
            was_removed = await room_manager.disconnect(normalized_code, participant_id, websocket)
            if was_removed:
                should_broadcast_left = False
                with session_factory() as db:
                    m = db.scalar(select(Meeting).where(Meeting.id == meeting_id))
                    p = db.scalar(select(Participant).where(Participant.id == participant_id))
                    if p and p.status == "joined":
                        now = utc_now()
                        p.status = "left"
                        p.left_at = now
                        p.last_seen_at = now
                        # Unexpected drop: the existing media connection keeps its authorization
                        # only until disconnected_at + media_reconnect_grace_seconds.
                        p.disconnected_at = now
                        if m:
                            m.last_activity_at = now
                            m.updated_at = now
                        db.commit()
                        should_broadcast_left = True
                if should_broadcast_left:
                    await room_manager.broadcast(
                        normalized_code,
                        "participant_left",
                        {"participant_id": participant_id, "reason": "disconnected"},
                    )
