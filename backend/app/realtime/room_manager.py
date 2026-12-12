"""Application-scoped WebSocket RoomManager for real-time meeting state and broadcasts."""

import asyncio
from typing import Any

from fastapi import WebSocket


class RoomManager:
    """Tracks active WebSocket connections per meeting_code within a single FastAPI app instance."""

    def __init__(self) -> None:
        self._rooms: dict[str, dict[str, WebSocket]] = {}
        self._lock = asyncio.Lock()

    async def connect(self, meeting_code: str, participant_id: str, websocket: WebSocket) -> None:
        """Register an already-accepted, authenticated participant WebSocket.

        Any stale socket for the same participant is replaced and closed.
        """
        stale_socket: WebSocket | None = None
        async with self._lock:
            room = self._rooms.setdefault(meeting_code, {})
            stale_socket = room.get(participant_id)
            room[participant_id] = websocket

        if stale_socket is not None and stale_socket is not websocket:
            try:
                await stale_socket.close(code=4001, reason="Replaced by new connection")
            except Exception:
                pass

    async def disconnect(
        self, meeting_code: str, participant_id: str, websocket: WebSocket
    ) -> bool:
        """Unregister websocket only if it is still the active socket for participant_id."""
        async with self._lock:
            room = self._rooms.get(meeting_code)
            if not room or room.get(participant_id) is not websocket:
                return False
            del room[participant_id]
            if not room:
                del self._rooms[meeting_code]
            return True

    async def send_personal(
        self, websocket: WebSocket, event_type: str, payload: dict[str, Any]
    ) -> bool:
        """Send an event directly to a specific WebSocket."""
        try:
            await websocket.send_json({"type": event_type, "payload": payload})
            return True
        except Exception:
            return False

    async def send_to_participant(
        self,
        meeting_code: str,
        participant_id: str,
        event_type: str,
        payload: dict[str, Any],
    ) -> bool:
        """Send an event to a specific participant if currently connected."""
        async with self._lock:
            websocket = self._rooms.get(meeting_code, {}).get(participant_id)
        if websocket is None:
            return False

        ok = await self.send_personal(websocket, event_type, payload)
        if not ok:
            await self.disconnect(meeting_code, participant_id, websocket)
        return ok

    async def broadcast(
        self,
        meeting_code: str,
        event_type: str,
        payload: dict[str, Any],
        exclude_participant_id: str | None = None,
    ) -> None:
        """Broadcast an event to all connected participants in a meeting room."""
        async with self._lock:
            targets = [
                (pid, ws)
                for pid, ws in self._rooms.get(meeting_code, {}).items()
                if pid != exclude_participant_id
            ]

        if not targets:
            return

        results = await asyncio.gather(
            *(self.send_personal(ws, event_type, payload) for _pid, ws in targets),
            return_exceptions=True,
        )
        for (pid, ws), result in zip(targets, results):
            if result is not True:
                await self.disconnect(meeting_code, pid, ws)

    async def close_participant(
        self,
        meeting_code: str,
        participant_id: str,
        code: int = 4003,
        reason: str = "Removed by host",
    ) -> None:
        """Remove and close a participant's WebSocket connection."""
        async with self._lock:
            room = self._rooms.get(meeting_code)
            websocket = room.pop(participant_id, None) if room else None
            if room is not None and not room:
                self._rooms.pop(meeting_code, None)

        if websocket is not None:
            try:
                await websocket.close(code=code, reason=reason)
            except Exception:
                pass

    async def close_room(
        self,
        meeting_code: str,
        code: int = 4010,
        reason: str = "Meeting ended",
    ) -> None:
        """Close and clear all WebSocket connections for a meeting room."""
        async with self._lock:
            room = self._rooms.pop(meeting_code, {})

        for websocket in room.values():
            try:
                await websocket.close(code=code, reason=reason)
            except Exception:
                pass

    async def close_all(self) -> None:
        """Close all active WebSocket connections on application shutdown."""
        async with self._lock:
            all_rooms = list(self._rooms.values())
            self._rooms.clear()

        for room in all_rooms:
            for websocket in room.values():
                try:
                    await websocket.close(code=1001, reason="Server shutting down")
                except Exception:
                    pass

    def get_connection_count(self, meeting_code: str) -> int:
        """Return number of currently registered WebSocket connections in a room."""
        return len(self._rooms.get(meeting_code, {}))
