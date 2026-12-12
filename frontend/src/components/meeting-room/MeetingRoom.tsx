"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ApiClientError,
  endMeeting,
  muteAllParticipants,
  muteParticipant,
  removeParticipant,
} from "@/lib/api";
import { clearJoinSession, ensureUniqueTabSession, getJoinSession } from "@/lib/storage";
import { useLiveKitRoom } from "@/hooks/useLiveKitRoom";
import { useMeetingSocket } from "@/hooks/useMeetingSocket";
import type {
  JoinMeetingResponse,
  MeetingSummary,
  MeetingTerminalReason,
  ParticipantPublic,
} from "@/types/meeting";
import { ControlToolbar } from "@/components/meeting-room/ControlToolbar";
import { MeetingStateScreen } from "@/components/meeting-room/MeetingStateScreen";
import { MeetingTopBar, type RoomViewMode } from "@/components/meeting-room/MeetingTopBar";
import { ParticipantsPanel } from "@/components/meeting-room/ParticipantsPanel";
import { RemoteAudioRenderer } from "@/components/meeting-room/RemoteAudioRenderer";
import { SpeakerView } from "@/components/meeting-room/SpeakerView";
import { VideoGrid } from "@/components/meeting-room/VideoGrid";

export function MeetingRoom({ meetingCode }: { meetingCode: string }) {
  const [session, setSession] = useState<JoinMeetingResponse | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [meeting, setMeeting] = useState<MeetingSummary | null>(null);
  const [participants, setParticipants] = useState<ParticipantPublic[]>([]);

  const [isMuted, setIsMuted] = useState(false);
  const [isVideoOn, setIsVideoOn] = useState(true);
  const [viewMode, setViewMode] = useState<RoomViewMode>("gallery");
  const [participantsOpen, setParticipantsOpen] = useState(false);
  const [hostBusy, setHostBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [terminalReason, setTerminalReason] = useState<MeetingTerminalReason | null>(null);

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mediaPrefsRef = useRef({ isMuted: false, isVideoOn: true });
  mediaPrefsRef.current = { isMuted, isVideoOn };

  const showToast = useCallback((message: string) => {
    setToast(message);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 3500);
  }, []);

  // Teardown handles for the collision path; assigned after the hooks below are created.
  const releaseSocketRef = useRef<() => void>(() => {});
  const releaseMediaRef = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    let active = true;
    setHydrated(false);

    // The stored join session may have been cloned from another tab (browser "Duplicate Tab").
    // Never read or connect it until the guard has confirmed this tab owns its identity.
    const guard = ensureUniqueTabSession({
      onCollision: () => {
        // Another live tab owns this identity: release anything that might be using the cloned
        // credentials (without sending leave_meeting, which would evict the real owner) and
        // send this tab back through Pre-Join with its fresh identity.
        releaseSocketRef.current();
        void releaseMediaRef.current();
        if (!active) return;
        setSession(null);
        setMeeting(null);
        setParticipants([]);
      },
    });

    guard.ready.then(() => {
      if (!active) return;
      // On collision the guard has already cleared every cloned join session for this tab.
      const stored = getJoinSession(meetingCode);
      if (stored) {
        setSession(stored);
        setMeeting(stored.meeting);
        setParticipants(stored.participants);
        setIsMuted(stored.participant.is_muted);
        setIsVideoOn(stored.participant.is_video_on);
      }
      setHydrated(true);
    });

    return () => {
      active = false;
      guard.cleanup();
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    };
  }, [meetingCode]);

  const livekit = useLiveKitRoom({
    livekit: terminalReason ? null : session?.livekit ?? null,
    initialMuted: session?.participant.is_muted ?? false,
    initialVideoOn: session?.participant.is_video_on ?? true,
    onMediaError: showToast,
  });

  const handleRoomState = useCallback(
    (nextMeeting: MeetingSummary, nextParticipants: ParticipantPublic[]) => {
      setMeeting(nextMeeting);
      setParticipants(nextParticipants);
    },
    []
  );

  const handleParticipantJoined = useCallback((p: ParticipantPublic) => {
    setParticipants((prev) => {
      const exists = prev.some((item) => item.id === p.id);
      return exists ? prev.map((item) => (item.id === p.id ? p : item)) : [...prev, p];
    });
  }, []);

  const handleParticipantUpdated = useCallback(
    (p: ParticipantPublic) => {
      setParticipants((prev) => prev.map((item) => (item.id === p.id ? p : item)));
      if (session && p.id === session.participant.id) {
        setIsMuted(p.is_muted);
        setIsVideoOn(p.is_video_on);
      }
    },
    [session]
  );

  const handleParticipantLeft = useCallback((participantId: string) => {
    setParticipants((prev) => prev.filter((item) => item.id !== participantId));
  }, []);

  const handleForceMute = useCallback(
    async (byHostName: string, isMuteAll: boolean) => {
      if (isMuteAll && session?.participant.is_host) {
        return;
      }
      setIsMuted(true);
      if (session) {
        const selfParticipantId = session.participant.id;
        setParticipants((prev) =>
          prev.map((p) => (p.id === selfParticipantId ? { ...p, is_muted: true } : p))
        );
      }
      await livekit.setMicEnabled(false);
      showToast(
        isMuteAll
          ? `${byHostName} muted all participants`
          : `You were muted by ${byHostName}`
      );
    },
    [livekit, session, showToast]
  );

  const handleTerminalState = useCallback(
    async (reason: MeetingTerminalReason) => {
      await livekit.disconnectRoom();
      setTerminalReason(reason);
    },
    [livekit]
  );

  const { socketStatus, sendMediaStateUpdate, sendLeaveMeeting, disconnectSocket } = useMeetingSocket({
    meetingCode,
    session: terminalReason ? null : session,
    getLatestMediaPrefs: () => mediaPrefsRef.current,
    onRoomState: handleRoomState,
    onParticipantJoined: handleParticipantJoined,
    onParticipantUpdated: handleParticipantUpdated,
    onParticipantLeft: handleParticipantLeft,
    onForceMute: handleForceMute,
    onTerminalState: handleTerminalState,
    onSessionRefreshed: (newSession) => {
      setSession(newSession);
      setMeeting(newSession.meeting);
      setParticipants(newSession.participants);
    },
  });

  releaseSocketRef.current = disconnectSocket;
  releaseMediaRef.current = livekit.disconnectRoom;

  if (!hydrated) {
    return <div className="min-h-screen bg-[#131619]" />;
  }

  if (terminalReason) {
    return <MeetingStateScreen reason={terminalReason} meetingCode={meetingCode} />;
  }

  if (!session || !meeting) {
    return <MeetingStateScreen reason="missing_session" meetingCode={meetingCode} />;
  }

  const selfId = session.participant.id;
  const isHost = session.participant.is_host;
  const inviteUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/join/${meeting.invite_token}`
      : meeting.invite_url;

  const handleToggleMute = async () => {
    const nextMuted = !isMuted;
    if (session.livekit.enabled) {
      const ok = await livekit.setMicEnabled(!nextMuted);
      if (!ok) return;
    }
    setIsMuted(nextMuted);
    setParticipants((prev) =>
      prev.map((p) => (p.id === selfId ? { ...p, is_muted: nextMuted } : p))
    );
    sendMediaStateUpdate(nextMuted, isVideoOn);
  };

  const handleToggleVideo = async () => {
    const nextVideoOn = !isVideoOn;
    if (session.livekit.enabled) {
      const ok = await livekit.setCameraEnabled(nextVideoOn);
      if (!ok) return;
    }
    setIsVideoOn(nextVideoOn);
    setParticipants((prev) =>
      prev.map((p) => (p.id === selfId ? { ...p, is_video_on: nextVideoOn } : p))
    );
    sendMediaStateUpdate(isMuted, nextVideoOn);
  };

  const handleMuteAll = async () => {
    setHostBusy(true);
    try {
      const res = await muteAllParticipants(meeting.meeting_code, session.participant_token);
      setParticipants((prev) =>
        prev.map((p) => (p.is_host ? p : { ...p, is_muted: true }))
      );
      showToast(`Muted ${res.muted_count} participant${res.muted_count === 1 ? "" : "s"}`);
    } catch (err) {
      showToast(err instanceof ApiClientError ? err.message : "Failed to mute all participants.");
    } finally {
      setHostBusy(false);
    }
  };

  const handleMuteParticipant = async (targetId: string) => {
    setHostBusy(true);
    try {
      const updated = await muteParticipant(
        meeting.meeting_code,
        targetId,
        session.participant_token
      );
      setParticipants((prev) => prev.map((p) => (p.id === targetId ? updated : p)));
      showToast(`Muted ${updated.display_name}`);
    } catch (err) {
      showToast(err instanceof ApiClientError ? err.message : "Failed to mute participant.");
    } finally {
      setHostBusy(false);
    }
  };

  const handleRemoveParticipant = async (targetId: string) => {
    setHostBusy(true);
    try {
      await removeParticipant(meeting.meeting_code, targetId, session.participant_token);
      setParticipants((prev) => prev.filter((p) => p.id !== targetId));
      showToast("Participant removed from meeting");
    } catch (err) {
      showToast(err instanceof ApiClientError ? err.message : "Failed to remove participant.");
    } finally {
      setHostBusy(false);
    }
  };

  const handleLeaveMeeting = async () => {
    sendLeaveMeeting();
    await livekit.disconnectRoom();
    setTerminalReason("left");
  };

  const handleEndMeetingForAll = async () => {
    setHostBusy(true);
    try {
      await endMeeting(meeting.meeting_code, session.participant_token);
      clearJoinSession(meeting.meeting_code);
      await livekit.disconnectRoom();
      setTerminalReason("ended");
    } catch (err) {
      showToast(err instanceof ApiClientError ? err.message : "Failed to end meeting.");
    } finally {
      setHostBusy(false);
    }
  };

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#131619] text-white">
      <MeetingTopBar
        meeting={meeting}
        viewMode={viewMode}
        onChangeViewMode={setViewMode}
        livekitEnabled={session.livekit.enabled}
        socketStatus={socketStatus}
      />

      <RemoteAudioRenderer
        audioTracksByIdentity={livekit.audioTracksByIdentity}
        onStartAudio={livekit.startAudio}
      />

      {/* Screen-Sharing Status Banner */}
      {livekit.isScreenSharing && (
        <div
          role="status"
          className="flex shrink-0 items-center justify-center gap-3 bg-[#1E3A2F] px-4 py-1.5 text-[12px] font-medium text-white border-b border-[#23B559]/40"
        >
          <span className="h-2 w-2 rounded-full bg-[#23B559]" />
          <span>You are sharing your screen</span>
          <button
            type="button"
            onClick={livekit.toggleScreenShare}
            className="rounded-[6px] bg-[#E02828] px-2.5 py-0.5 text-[11px] font-semibold text-white transition-colors hover:bg-[#C81E1E] cursor-pointer"
          >
            Stop Share
          </button>
        </div>
      )}

      {/* Toast Banner */}
      {toast && (
        <div
          role="status"
          className="pointer-events-none fixed left-1/2 top-14 z-50 -translate-x-1/2 rounded-[8px] border border-[#2D3138] bg-[#1C1F24]/95 px-4 py-2 text-[13px] font-medium text-white shadow-lg"
        >
          {toast}
        </div>
      )}

      {/* Main Video Stage + Collapsible Participants Panel */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <main className="min-w-0 flex-1 overflow-hidden bg-[#131619]">
          {viewMode === "gallery" ? (
            <VideoGrid
              participants={participants}
              selfId={selfId}
              activeSpeakerIds={livekit.activeSpeakerIds}
              videoTracksByIdentity={livekit.videoTracksByIdentity}
              screenShare={livekit.screenShare}
            />
          ) : (
            <SpeakerView
              participants={participants}
              selfId={selfId}
              activeSpeakerIds={livekit.activeSpeakerIds}
              videoTracksByIdentity={livekit.videoTracksByIdentity}
              screenShare={livekit.screenShare}
            />
          )}
        </main>

        <ParticipantsPanel
          open={participantsOpen}
          participants={participants}
          selfId={selfId}
          isHost={isHost}
          inviteUrl={inviteUrl}
          hostBusy={hostBusy}
          onClose={() => setParticipantsOpen(false)}
          onMuteParticipant={handleMuteParticipant}
          onRemoveParticipant={handleRemoveParticipant}
          onMuteAll={handleMuteAll}
        />
      </div>

      <ControlToolbar
        isMuted={isMuted}
        isVideoOn={isVideoOn}
        isHost={isHost}
        isScreenSharing={livekit.isScreenSharing}
        livekitEnabled={session.livekit.enabled}
        isMediaReady={livekit.isMediaReady}
        participantCount={participants.length}
        participantsOpen={participantsOpen}
        audioDevices={livekit.audioDevices}
        videoDevices={livekit.videoDevices}
        selectedAudioDeviceId={livekit.selectedAudioDeviceId}
        selectedVideoDeviceId={livekit.selectedVideoDeviceId}
        hostBusy={hostBusy}
        onToggleMute={handleToggleMute}
        onToggleVideo={handleToggleVideo}
        onSelectAudioDevice={livekit.switchAudioDevice}
        onSelectVideoDevice={livekit.switchVideoDevice}
        onToggleParticipants={() => setParticipantsOpen((prev) => !prev)}
        onToggleScreenShare={livekit.toggleScreenShare}
        onMuteAll={handleMuteAll}
        onLeaveMeeting={handleLeaveMeeting}
        onEndMeetingForAll={handleEndMeetingForAll}
      />
    </div>
  );
}
