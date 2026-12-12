"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiClientError, joinMeeting } from "@/lib/api";
import {
  clearJoinSession,
  getHostSecret,
  getOrCreateClientSessionId,
  saveJoinSession,
} from "@/lib/storage";
import type {
  ClientWsEvent,
  JoinMeetingResponse,
  MeetingSummary,
  MeetingTerminalReason,
  ParticipantPublic,
  ServerWsEvent,
} from "@/types/meeting";

const WS_BASE = (process.env.NEXT_PUBLIC_WS_URL || "ws://127.0.0.1:8000").replace(/\/$/, "");
const HEARTBEAT_MS = 20_000;
const STABLE_CONNECTION_MS = 30_000;
const MAX_RECONNECT_ATTEMPTS = 5;

export function computeReconnectDelayMs(attempt: number): number {
  return Math.min(1000 * Math.pow(2, attempt), 10_000);
}

export type SocketStatus = "connecting" | "connected" | "reconnecting" | "disconnected";

interface UseMeetingSocketOptions {
  meetingCode: string;
  session: JoinMeetingResponse | null;
  getLatestMediaPrefs: () => { isMuted: boolean; isVideoOn: boolean };
  onRoomState: (meeting: MeetingSummary, participants: ParticipantPublic[]) => void;
  onParticipantJoined: (participant: ParticipantPublic) => void;
  onParticipantUpdated: (participant: ParticipantPublic) => void;
  onParticipantLeft: (participantId: string) => void;
  onForceMute: (byHostName: string, isMuteAll: boolean) => void;
  onTerminalState: (reason: MeetingTerminalReason) => void;
  onSessionRefreshed: (newSession: JoinMeetingResponse) => void;
}

export function useMeetingSocket({
  meetingCode,
  session,
  getLatestMediaPrefs,
  onRoomState,
  onParticipantJoined,
  onParticipantUpdated,
  onParticipantLeft,
  onForceMute,
  onTerminalState,
  onSessionRefreshed,
}: UseMeetingSocketOptions) {
  const [status, setStatus] = useState<SocketStatus>("disconnected");
  const wsRef = useRef<WebSocket | null>(null);
  const heartbeatRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stabilityTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const intentionalLeaveRef = useRef(false);
  const terminalRef = useRef(false);
  const attemptRef = useRef(0);
  const unmountedRef = useRef(false);
  const currentTokenRef = useRef<string | null>(null);
  const sessionIsHostRef = useRef<boolean>(Boolean(session?.participant.is_host));
  sessionIsHostRef.current = Boolean(session?.participant.is_host);

  // Keep latest callbacks in refs so socket listeners never use stale closures
  const callbacksRef = useRef({
    getLatestMediaPrefs,
    onRoomState,
    onParticipantJoined,
    onParticipantUpdated,
    onParticipantLeft,
    onForceMute,
    onTerminalState,
    onSessionRefreshed,
  });
  callbacksRef.current = {
    getLatestMediaPrefs,
    onRoomState,
    onParticipantJoined,
    onParticipantUpdated,
    onParticipantLeft,
    onForceMute,
    onTerminalState,
    onSessionRefreshed,
  };

  const clearTimers = useCallback(() => {
    if (heartbeatRef.current) {
      clearInterval(heartbeatRef.current);
      heartbeatRef.current = null;
    }
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (stabilityTimerRef.current) {
      clearTimeout(stabilityTimerRef.current);
      stabilityTimerRef.current = null;
    }
  }, []);

  const sendEvent = useCallback((event: ClientWsEvent) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(event));
    }
  }, []);

  const sendMediaStateUpdate = useCallback(
    (isMuted: boolean, isVideoOn: boolean) => {
      sendEvent({
        type: "media_state_update",
        payload: { is_muted: isMuted, is_video_on: isVideoOn },
      });
    },
    [sendEvent]
  );

  const sendLeaveMeeting = useCallback(() => {
    intentionalLeaveRef.current = true;
    clearTimers();
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: "leave_meeting", payload: {} }));
      ws.close(1000, "Left meeting");
    }
    wsRef.current = null;
    clearJoinSession(meetingCode);
    setStatus("disconnected");
  }, [clearTimers, meetingCode]);

  const connectWithToken = useCallback(
    (token: string, displayName: string) => {
      if (unmountedRef.current || intentionalLeaveRef.current || terminalRef.current) return;

      // Prevent duplicate sockets
      if (wsRef.current) {
        const prev = wsRef.current;
        wsRef.current = null;
        try {
          prev.onclose = null;
          prev.close(1000, "Replacing socket");
        } catch {
          // Ignore
        }
      }

      clearTimers();
      currentTokenRef.current = token;
      setStatus(attemptRef.current > 0 ? "reconnecting" : "connecting");

      const clientSessionId = getOrCreateClientSessionId();
      const wsUrl = `${WS_BASE}/ws/meetings/${encodeURIComponent(
        meetingCode
      )}?token=${encodeURIComponent(token)}&client_session_id=${encodeURIComponent(
        clientSessionId
      )}`;

      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (unmountedRef.current || wsRef.current !== ws) return;
        setStatus("connected");
        // Reset reconnect attempt counter only after connection remains stable for 30s
        stabilityTimerRef.current = setTimeout(() => {
          if (!unmountedRef.current && wsRef.current === ws) {
            attemptRef.current = 0;
          }
        }, STABLE_CONNECTION_MS);

        heartbeatRef.current = setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "ping", payload: {} }));
          }
        }, HEARTBEAT_MS);
      };

      ws.onmessage = (evt) => {
        if (unmountedRef.current) return;
        try {
          const msg = JSON.parse(evt.data as string) as ServerWsEvent;
          switch (msg.type) {
            case "room_state":
              callbacksRef.current.onRoomState(msg.payload.meeting, msg.payload.participants);
              break;
            case "participant_joined":
              callbacksRef.current.onParticipantJoined(msg.payload.participant);
              break;
            case "participant_updated":
              callbacksRef.current.onParticipantUpdated(msg.payload.participant);
              break;
            case "participant_left":
              callbacksRef.current.onParticipantLeft(msg.payload.participant_id);
              break;
            case "host_muted_all":
              callbacksRef.current.onForceMute(msg.payload.by_host_name, true);
              break;
            case "force_mute":
              callbacksRef.current.onForceMute(msg.payload.by_host_name, false);
              break;
            case "kicked":
              terminalRef.current = true;
              clearTimers();
              clearJoinSession(meetingCode);
              callbacksRef.current.onTerminalState("removed");
              break;
            case "meeting_ended":
              terminalRef.current = true;
              clearTimers();
              clearJoinSession(meetingCode);
              callbacksRef.current.onTerminalState("ended");
              break;
            case "pong":
              break;
          }
        } catch {
          // Ignore malformed JSON frames
        }
      };

      ws.onclose = (closeEvt) => {
        clearTimers();
        if (wsRef.current === ws) {
          wsRef.current = null;
        }
        if (unmountedRef.current || intentionalLeaveRef.current || terminalRef.current) {
          setStatus("disconnected");
          return;
        }

        if (closeEvt.code === 4003) {
          terminalRef.current = true;
          clearJoinSession(meetingCode);
          callbacksRef.current.onTerminalState("removed");
          setStatus("disconnected");
          return;
        }
        if (closeEvt.code === 4010) {
          terminalRef.current = true;
          clearJoinSession(meetingCode);
          callbacksRef.current.onTerminalState("ended");
          setStatus("disconnected");
          return;
        }

        // Unexpected disconnect: recover via REST /join with exponential backoff
        if (attemptRef.current >= MAX_RECONNECT_ATTEMPTS) {
          setStatus("disconnected");
          return;
        }

        const isImmediateReloadRecovery = closeEvt.code === 4001 && attemptRef.current === 0;
        const delayMs = isImmediateReloadRecovery
          ? 0
          : computeReconnectDelayMs(attemptRef.current);
        attemptRef.current += 1;
        setStatus("reconnecting");

        reconnectTimerRef.current = setTimeout(async () => {
          if (unmountedRef.current || intentionalLeaveRef.current || terminalRef.current) return;
          try {
            const prefs = callbacksRef.current.getLatestMediaPrefs();
            const explicitHostSecret = sessionIsHostRef.current
              ? getHostSecret(meetingCode)
              : null;
            const refreshed = await joinMeeting(
              meetingCode,
              {
                display_name: displayName,
                client_session_id: getOrCreateClientSessionId(),
                initial_muted: prefs.isMuted,
                initial_video_on: prefs.isVideoOn,
              },
              explicitHostSecret
            );
            saveJoinSession(meetingCode, refreshed);
            callbacksRef.current.onSessionRefreshed(refreshed);
            connectWithToken(refreshed.participant_token, refreshed.participant.display_name);
          } catch (err) {
            if (err instanceof ApiClientError) {
              if (err.code === "PARTICIPANT_REMOVED" || err.status === 403) {
                terminalRef.current = true;
                clearJoinSession(meetingCode);
                callbacksRef.current.onTerminalState("removed");
                setStatus("disconnected");
                return;
              }
              if (err.status === 410) {
                terminalRef.current = true;
                clearJoinSession(meetingCode);
                callbacksRef.current.onTerminalState("ended");
                setStatus("disconnected");
                return;
              }
              if (err.status === 401 || err.status === 404) {
                terminalRef.current = true;
                clearJoinSession(meetingCode);
                callbacksRef.current.onTerminalState("unauthorized");
                setStatus("disconnected");
                return;
              }
            }
            setStatus("disconnected");
          }
        }, delayMs);
      };
    },
    [clearTimers, meetingCode]
  );

  useEffect(() => {
    unmountedRef.current = false;
    return () => {
      unmountedRef.current = true;
      clearTimers();
      if (wsRef.current) {
        const sock = wsRef.current;
        wsRef.current = null;
        try {
          sock.onclose = null;
          sock.close(1000, "Component unmounted");
        } catch {
          // Ignore
        }
      }
    };
  }, [clearTimers]);

  const token = session?.participant_token ?? null;
  const displayName = session?.participant.display_name ?? null;

  useEffect(() => {
    if (!token || !displayName) return;
    if (currentTokenRef.current === token && wsRef.current) {
      return;
    }
    connectWithToken(token, displayName);
  }, [token, displayName, connectWithToken]);

  return {
    socketStatus: status,
    sendMediaStateUpdate,
    sendLeaveMeeting,
  };
}
