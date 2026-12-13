"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Maximize2, Mic, MicOff, PhoneOff, Video, VideoOff } from "lucide-react";
import {
  ApiClientError,
  admitParticipant,
  endMeeting,
  lowerAllHands,
  lowerParticipantHand,
  muteAllParticipants,
  muteParticipant,
  removeParticipant,
  updateMeetingSettings,
} from "@/lib/api";
import { clearJoinSession, ensureUniqueTabSession, getJoinSession, saveJoinSession } from "@/lib/storage";
import { useLiveKitRoom } from "@/hooks/useLiveKitRoom";
import { useMeetingSocket } from "@/hooks/useMeetingSocket";
import type {
  ChatMessagePublic,
  JoinMeetingResponse,
  LiveKitJoinInfo,
  MeetingSettingsResponse,
  MeetingSummary,
  MeetingTerminalReason,
  ParticipantPublic,
  UpdateMeetingSettingsRequest,
} from "@/types/meeting";
import { AppShell } from "@/components/layout/AppShell";
import { ControlToolbar } from "@/components/meeting-room/ControlToolbar";
import { ChatPanel } from "@/components/meeting-room/ChatPanel";
import { InviteModal } from "@/components/meeting-room/InviteModal";
import {
  MeetingSettingsModal,
  type SettingsTab,
} from "@/components/meeting-room/MeetingSettingsModal";
import { MeetingStateScreen } from "@/components/meeting-room/MeetingStateScreen";
import { MeetingTopBar, type RoomViewMode } from "@/components/meeting-room/MeetingTopBar";
import { ParticipantsPanel } from "@/components/meeting-room/ParticipantsPanel";
import { ParticipantTile } from "@/components/meeting-room/ParticipantTile";
import { ReactionsOverlay, type FloatingReaction } from "@/components/meeting-room/ReactionsOverlay";
import { RemoteAudioRenderer } from "@/components/meeting-room/RemoteAudioRenderer";
import { SpeakerView } from "@/components/meeting-room/SpeakerView";
import { VideoEffectsModal } from "@/components/meeting-room/VideoEffectsModal";
import { VideoGrid } from "@/components/meeting-room/VideoGrid";

export function MeetingRoom({
  meetingCode,
  minimized = false,
  onMeetingClosed,
}: {
  meetingCode: string;
  minimized?: boolean;
  onMeetingClosed?: () => void;
}) {
  const router = useRouter();
  const [session, setSession] = useState<JoinMeetingResponse | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [meeting, setMeeting] = useState<MeetingSummary | null>(null);
  const [participants, setParticipants] = useState<ParticipantPublic[]>([]);

  const [isMuted, setIsMuted] = useState(false);
  const [isVideoOn, setIsVideoOn] = useState(true);
  const [viewMode, setViewMode] = useState<RoomViewMode>("gallery");
  const [showSelfView, setShowSelfView] = useState(true);
  const [mirrorVideo, setMirrorVideo] = useState(true);
  const [hideNonVideo, setHideNonVideo] = useState(false);
  const [pinnedParticipantId, setPinnedParticipantId] = useState<string | null>(null);
  const [participantsOpen, setParticipantsOpen] = useState(false);
  const [chatOpen, setChatOpen] = useState(false);
  const [showChatPreviews, setShowChatPreviews] = useState(true);
  const [chatPreview, setChatPreview] = useState<{
    id: string;
    senderName: string;
    isDirect: boolean;
    threadKey: string;
    content: string;
  } | null>(null);
  const [videoEffectsOpen, setVideoEffectsOpen] = useState(false);
  const [settingsModalOpen, setSettingsModalOpen] = useState(false);
  const [settingsModalTab, setSettingsModalTab] = useState<SettingsTab>("audio");
  const [inviteOpen, setInviteOpen] = useState(false);
  const [chatMessages, setChatMessages] = useState<ChatMessagePublic[]>([]);
  const [activeChatTarget, setActiveChatTarget] = useState<string>("everyone");
  const [unreadByThread, setUnreadByThread] = useState<Record<string, number>>({});
  const [waitingParticipants, setWaitingParticipants] = useState<ParticipantPublic[]>([]);
  const [inWaitingRoom, setInWaitingRoom] = useState(false);
  const [reactions, setReactions] = useState<FloatingReaction[]>([]);
  const [raisedHandIds, setRaisedHandIds] = useState<Set<string>>(() => new Set());
  const [hostBusy, setHostBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const [terminalReason, setTerminalReason] = useState<MeetingTerminalReason | null>(null);
  const [pipPos, setPipPos] = useState<{ x: number; y: number } | null>(null);
  const pipRef = useRef<HTMLElement | null>(null);
  const pipDragRef = useRef<{ offsetX: number; offsetY: number } | null>(null);

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const drag = pipDragRef.current;
      const el = pipRef.current;
      if (!drag || !el) return;
      const rect = el.getBoundingClientRect();
      const maxX = Math.max(8, window.innerWidth - rect.width - 8);
      const maxY = Math.max(8, window.innerHeight - rect.height - 8);
      const x = Math.min(maxX, Math.max(8, e.clientX - drag.offsetX));
      const y = Math.min(maxY, Math.max(8, e.clientY - drag.offsetY));
      setPipPos({ x, y });
    };
    const onPointerUp = () => {
      pipDragRef.current = null;
    };
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
    };
  }, []);

  const handlePipDragStart = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = pipRef.current;
    if (!el || (e.target as HTMLElement).closest("button")) return;
    const rect = el.getBoundingClientRect();
    pipDragRef.current = {
      offsetX: e.clientX - rect.left,
      offsetY: e.clientY - rect.top,
    };
  };

  const chatOpenRef = useRef(false);
  chatOpenRef.current = chatOpen;
  const showChatPreviewsRef = useRef(true);
  showChatPreviewsRef.current = showChatPreviews;
  const activeChatTargetRef = useRef("everyone");
  activeChatTargetRef.current = activeChatTarget;
  const selfIdRef = useRef("");
  selfIdRef.current = session?.participant.id ?? "";

  const totalUnreadChat = Object.values(unreadByThread).reduce((acc, n) => acc + n, 0);

  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chatPreviewTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const endingAsHostRef = useRef(false);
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
        setInWaitingRoom(stored.participant_status === "waiting");
        setIsMuted(stored.participant.is_muted);
        setIsVideoOn(stored.participant.is_video_on);
      }
      setHydrated(true);
    });

    return () => {
      active = false;
      guard.cleanup();
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (chatPreviewTimerRef.current) clearTimeout(chatPreviewTimerRef.current);
    };
  }, [meetingCode]);

  const pushReaction = useCallback((senderName: string, emoji: string) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const lane = Math.floor(Math.random() * 5);
    setReactions((prev) => [...prev.slice(-6), { id, senderName, emoji, lane }]);
    setTimeout(() => {
      setReactions((prev) => prev.filter((item) => item.id !== id));
    }, 3100);
  }, []);

  const handleIncomingChat = useCallback((item: ChatMessagePublic) => {
    setChatMessages((prev) =>
      prev.some((existing) => existing.id === item.id) ? prev : [...prev, item]
    );
    const myId = selfIdRef.current;
    if (item.sender_id !== myId) {
      const threadKey = item.recipient_id ? item.sender_id : "everyone";
      if (!chatOpenRef.current || activeChatTargetRef.current !== threadKey) {
        setUnreadByThread((prev) => ({
          ...prev,
          [threadKey]: (prev[threadKey] ?? 0) + 1,
        }));
      }
      if (!chatOpenRef.current && showChatPreviewsRef.current) {
        setChatPreview({
          id: item.id,
          senderName: item.sender_name,
          isDirect: Boolean(item.recipient_id),
          threadKey,
          content: item.content,
        });
        if (chatPreviewTimerRef.current) clearTimeout(chatPreviewTimerRef.current);
        chatPreviewTimerRef.current = setTimeout(() => setChatPreview(null), 4000);
      }
    }
  }, []);

  const livekit = useLiveKitRoom({
    livekit: terminalReason || inWaitingRoom ? null : session?.livekit ?? null,
    initialMuted: session?.participant.is_muted ?? false,
    initialVideoOn: session?.participant.is_video_on ?? true,
    onMediaError: showToast,
  });

  const handleRoomState = useCallback(
    (
      nextMeeting: MeetingSummary,
      nextParticipants: ParticipantPublic[],
      extras?: {
        raisedHandIds?: string[];
        chatHistory?: ChatMessagePublic[];
        waitingParticipants?: ParticipantPublic[];
      }
    ) => {
      setMeeting(nextMeeting);
      setParticipants(nextParticipants);
      setInWaitingRoom(false);
      if (extras?.raisedHandIds) {
        setRaisedHandIds(new Set(extras.raisedHandIds));
      }
      if (extras?.chatHistory) {
        setChatMessages(extras.chatHistory);
      }
      if (extras?.waitingParticipants) {
        setWaitingParticipants(extras.waitingParticipants);
      }
    },
    []
  );

  const handleParticipantJoined = useCallback((p: ParticipantPublic) => {
    setWaitingParticipants((prev) => prev.filter((item) => item.id !== p.id));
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
    setWaitingParticipants((prev) => prev.filter((item) => item.id !== participantId));
    setRaisedHandIds((prev) => {
      if (!prev.has(participantId)) return prev;
      const next = new Set(prev);
      next.delete(participantId);
      return next;
    });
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
      if (reason === "ended" && endingAsHostRef.current) {
        onMeetingClosed?.();
        router.push("/");
        return;
      }
      setTerminalReason(reason);
    },
    [livekit, onMeetingClosed, router]
  );

  const {
    socketStatus,
    sendMediaStateUpdate,
    sendChatMessage,
    sendReaction,
    sendRaiseHand,
    sendRenameParticipant,
    sendLeaveMeeting,
    disconnectSocket,
  } = useMeetingSocket({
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
      setInWaitingRoom(newSession.participant_status === "waiting");
    },
    onChatMessage: handleIncomingChat,
    onReaction: (r) => pushReaction(r.sender_name, r.emoji),
    onHandStateUpdated: (pid, raised) => {
      setRaisedHandIds((prev) => {
        const next = new Set(prev);
        if (raised) next.add(pid);
        else next.delete(pid);
        return next;
      });
    },
    onMeetingSettingsUpdated: (settings: MeetingSettingsResponse) => {
      setMeeting((prev) => (prev ? { ...prev, ...settings } : prev));
    },
    onWaitingRoom: (nextMeeting) => {
      setMeeting(nextMeeting);
      setInWaitingRoom(true);
    },
    onParticipantWaiting: (wp) => {
      setWaitingParticipants((prev) =>
        prev.some((item) => item.id === wp.id) ? prev : [...prev, wp]
      );
      showToast(`${wp.display_name} entered the waiting room`);
    },
    onAdmitted: (payload: {
      participant: ParticipantPublic;
      livekit: LiveKitJoinInfo;
      participants: ParticipantPublic[];
    }) => {
      setInWaitingRoom(false);
      setParticipants(payload.participants);
      setSession((prev) => {
        if (!prev) return prev;
        const updated: JoinMeetingResponse = {
          ...prev,
          participant: payload.participant,
          participant_status: "joined",
          livekit: payload.livekit,
          participants: payload.participants,
        };
        saveJoinSession(meetingCode, updated);
        return updated;
      });
      showToast("The host admitted you into the meeting");
    },
    onSocketError: (_code, message) => {
      showToast(message);
    },
  });

  releaseSocketRef.current = disconnectSocket;
  releaseMediaRef.current = livekit.disconnectRoom;

  useEffect(() => {
    if (minimized && terminalReason) {
      onMeetingClosed?.();
    }
  }, [minimized, terminalReason, onMeetingClosed]);

  if (!hydrated) {
    return minimized ? null : <div className="min-h-screen bg-[#131619]" />;
  }

  if (terminalReason) {
    if (minimized) {
      return null;
    }
    return <MeetingStateScreen reason={terminalReason} meetingCode={meetingCode} />;
  }

  if (!session || !meeting) {
    if (minimized) {
      return null;
    }
    return <MeetingStateScreen reason="missing_session" meetingCode={meetingCode} />;
  }

  if (inWaitingRoom) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-[#131619] px-6 text-center text-white">
        <div className="w-full max-w-[440px] rounded-[16px] border border-[#2D3138] bg-[#1C1F24] p-7 shadow-xl">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-[#0E72ED]/20 text-[#2D8CFF]">
            <span className="h-3 w-3 animate-ping rounded-full bg-[#2D8CFF]" />
          </div>
          <h1 className="text-[18px] font-semibold">{meeting.title}</h1>
          <p className="mt-2 text-[14px] text-[#D1D5DB]">
            Please wait, the meeting host will let you in soon.
          </p>
          <p className="mt-1 text-[12px] text-[#A0A6B1]">
            Host: {meeting.host_display_name}
          </p>
          <button
            type="button"
            onClick={() => {
              sendLeaveMeeting();
              setTerminalReason("left");
            }}
            className="mt-6 h-[38px] rounded-[8px] bg-[#E02828] px-5 text-[13px] font-semibold text-white hover:bg-[#C81E1E] cursor-pointer"
          >
            Leave Waiting Room
          </button>
        </div>
      </div>
    );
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

  const handleMuteAll = async (allowUnmuteChoice?: boolean) => {
    setHostBusy(true);
    try {
      if (
        typeof allowUnmuteChoice === "boolean" &&
        allowUnmuteChoice !== (meeting.allow_unmute !== false)
      ) {
        const updated = await updateMeetingSettings(
          meeting.meeting_code,
          { allow_unmute: allowUnmuteChoice },
          session.participant_token
        );
        setMeeting((prev) => (prev ? { ...prev, ...updated } : prev));
      }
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

  const handleCopyInviteLink = async () => {
    try {
      await navigator.clipboard.writeText(inviteUrl);
      showToast("Invitation link copied");
    } catch {
      showToast("Unable to copy invitation link");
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

  const handleSendChat = (recipientId: string | null, content: string): boolean => {
    const ok = sendChatMessage(recipientId, content);
    if (!ok) {
      showToast("Chat connection unavailable. Reconnecting...");
    }
    return ok;
  };

  const handleSendReaction = (emoji: string) => {
    if (!isHost && meeting.allow_reactions === false) {
      showToast("Reactions are disabled by the host.");
      return;
    }
    sendReaction(emoji);
  };

  const handleToggleRaiseHand = () => {
    const nextRaised = !raisedHandIds.has(selfId);
    sendRaiseHand(nextRaised);
  };

  const handleTogglePin = (targetId: string) => {
    setPinnedParticipantId((prev) => (prev === targetId ? null : targetId));
  };

  const handleRenameParticipant = (targetId: string, displayName: string): boolean => {
    const ok = sendRenameParticipant(displayName, targetId === selfId ? undefined : targetId);
    if (!ok) {
      showToast("Connection unavailable. Unable to rename right now.");
    }
    return ok;
  };

  const handleUpdateSettings = async (patch: UpdateMeetingSettingsRequest) => {
    setHostBusy(true);
    try {
      const updated = await updateMeetingSettings(
        meeting.meeting_code,
        patch,
        session.participant_token
      );
      setMeeting((prev) => (prev ? { ...prev, ...updated } : prev));
    } catch (err) {
      showToast(err instanceof ApiClientError ? err.message : "Failed to update meeting settings.");
    } finally {
      setHostBusy(false);
    }
  };

  const handleAdmitParticipant = async (targetId: string) => {
    setHostBusy(true);
    try {
      const admitted = await admitParticipant(
        meeting.meeting_code,
        targetId,
        session.participant_token
      );
      setWaitingParticipants((prev) => prev.filter((p) => p.id !== targetId));
      setParticipants((prev) =>
        prev.some((p) => p.id === admitted.id) ? prev : [...prev, admitted]
      );
      showToast(`Admitted ${admitted.display_name}`);
    } catch (err) {
      showToast(err instanceof ApiClientError ? err.message : "Failed to admit participant.");
    } finally {
      setHostBusy(false);
    }
  };

  const handleLowerHand = async (targetId: string) => {
    setHostBusy(true);
    try {
      await lowerParticipantHand(meeting.meeting_code, targetId, session.participant_token);
      setRaisedHandIds((prev) => {
        const next = new Set(prev);
        next.delete(targetId);
        return next;
      });
    } catch (err) {
      showToast(err instanceof ApiClientError ? err.message : "Failed to lower hand.");
    } finally {
      setHostBusy(false);
    }
  };

  const handleLowerAllHands = async () => {
    setHostBusy(true);
    try {
      await lowerAllHands(meeting.meeting_code, session.participant_token);
      setRaisedHandIds(new Set());
      showToast("Lowered all raised hands");
    } catch (err) {
      showToast(err instanceof ApiClientError ? err.message : "Failed to lower all hands.");
    } finally {
      setHostBusy(false);
    }
  };

  const handleOpenDirectChat = (targetId: string) => {
    setActiveChatTarget(targetId);
    setUnreadByThread((prev) => ({ ...prev, [targetId]: 0 }));
    setChatOpen(true);
    setParticipantsOpen(false);
  };

  const handleLeaveMeeting = async () => {
    sendLeaveMeeting();
    await livekit.disconnectRoom();
    if (minimized) {
      clearJoinSession(meeting.meeting_code);
      onMeetingClosed?.();
      return;
    }
    setTerminalReason("left");
  };

  const handleEndMeetingForAll = async () => {
    setHostBusy(true);
    endingAsHostRef.current = true;
    try {
      await endMeeting(meeting.meeting_code, session.participant_token);
      clearJoinSession(meeting.meeting_code);
      await livekit.disconnectRoom();
      onMeetingClosed?.();
      // Host is returned directly to Home instead of seeing the "Meeting Ended" screen
      router.push("/");
    } catch (err) {
      endingAsHostRef.current = false;
      showToast(err instanceof ApiClientError ? err.message : "Failed to end meeting.");
    } finally {
      setHostBusy(false);
    }
  };

  if (minimized) {
    const pipParticipant =
      (pinnedParticipantId ? participants.find((p) => p.id === pinnedParticipantId) : null) ??
      participants.find((p) => p.id !== selfId && livekit.activeSpeakerIds.has(p.id)) ??
      participants.find((p) => p.id !== selfId) ??
      participants.find((p) => p.id === selfId) ??
      session.participant;

    return (
      <>
        <RemoteAudioRenderer
          audioTracksByIdentity={livekit.audioTracksByIdentity}
          onStartAudio={livekit.startAudio}
        />
        <aside
          ref={pipRef}
          aria-label="Minimized meeting window"
          style={pipPos ? { left: pipPos.x, top: pipPos.y, right: "auto", bottom: "auto" } : undefined}
          className="fixed bottom-[68px] right-3 z-50 w-[264px] overflow-hidden rounded-[12px] border border-[#2D3138] bg-[#1C1F24] text-white shadow-[0_18px_48px_rgba(0,0,0,0.6)] md:bottom-5 md:right-5 md:w-[300px]"
        >
          {/* Draggable PiP Header */}
          <div
            onPointerDown={handlePipDragStart}
            title="Drag to move"
            className="flex h-[34px] cursor-grab items-center justify-between border-b border-[#2D3138] bg-[#181A1F] px-2.5 touch-none select-none active:cursor-grabbing"
          >
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="h-2 w-2 shrink-0 rounded-full bg-[#23B559]" aria-hidden="true" />
              <span className="truncate text-[12px] font-medium text-white">
                {meeting.title}
              </span>
              <span className="shrink-0 text-[11px] text-[#A0A6B1]">
                ({participants.length})
              </span>
            </div>
            <button
              type="button"
              onClick={() => router.push(`/room/${meeting.meeting_code}`)}
              aria-label="Return to meeting"
              title="Return to meeting"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-[5px] text-[#D1D5DB] hover:bg-[#2D3138] hover:text-white cursor-pointer"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* PiP Live Video / Avatar Stage */}
          <button
            type="button"
            onClick={() => router.push(`/room/${meeting.meeting_code}`)}
            aria-label="Expand meeting room"
            className="block aspect-video w-full cursor-pointer bg-[#131619] p-1 text-left"
          >
            <ParticipantTile
              participant={pipParticipant}
              isSelf={pipParticipant.id === selfId}
              isActiveSpeaker={livekit.activeSpeakerIds.has(pipParticipant.id)}
              videoTrack={livekit.videoTracksByIdentity.get(pipParticipant.id)}
              compact
              mirrorSelf={mirrorVideo}
              isHandRaised={Boolean(raisedHandIds.has(pipParticipant.id))}
            />
          </button>

          {/* PiP Quick Controls */}
          <div className="flex items-center justify-between border-t border-[#2D3138] bg-[#181A1F] px-2.5 py-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void handleToggleMute()}
                aria-label={isMuted ? "Unmute" : "Mute"}
                title={isMuted ? "Unmute" : "Mute"}
                className={`flex h-8 w-8 items-center justify-center rounded-[8px] transition-colors cursor-pointer ${
                  isMuted
                    ? "bg-[#E02828]/20 text-[#FCA5A5] hover:bg-[#E02828]/30"
                    : "bg-[#2D3138] text-white hover:bg-[#3A3F47]"
                }`}
              >
                {isMuted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
              </button>
              <button
                type="button"
                onClick={() => void handleToggleVideo()}
                aria-label={isVideoOn ? "Stop video" : "Start video"}
                title={isVideoOn ? "Stop video" : "Start video"}
                className={`flex h-8 w-8 items-center justify-center rounded-[8px] transition-colors cursor-pointer ${
                  !isVideoOn
                    ? "bg-[#E02828]/20 text-[#FCA5A5] hover:bg-[#E02828]/30"
                    : "bg-[#2D3138] text-white hover:bg-[#3A3F47]"
                }`}
              >
                {isVideoOn ? <Video className="h-4 w-4" /> : <VideoOff className="h-4 w-4" />}
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => router.push(`/room/${meeting.meeting_code}`)}
                className="inline-flex h-8 items-center gap-1 rounded-[8px] bg-[#0E72ED] px-2.5 text-[11.5px] font-semibold text-white hover:bg-[#1A7DF5] cursor-pointer"
              >
                <Maximize2 className="h-3 w-3" />
                Open
              </button>
              <button
                type="button"
                onClick={() => void handleLeaveMeeting()}
                aria-label="Leave meeting"
                title="Leave meeting"
                className="flex h-8 w-8 items-center justify-center rounded-[8px] bg-[#E02828] text-white hover:bg-[#C81E1E] cursor-pointer"
              >
                <PhoneOff className="h-4 w-4" />
              </button>
            </div>
          </div>
        </aside>
      </>
    );
  }

  return (
    <AppShell>
      <div className="flex h-[calc(100dvh-56px-56px)] w-full flex-col overflow-hidden bg-[#131619] text-white md:h-[calc(100dvh-74px)] md:rounded-[12px]">
      <MeetingTopBar
        meeting={meeting}
        viewMode={viewMode}
        onChangeViewMode={setViewMode}
        showSelfView={showSelfView}
        hideNonVideo={hideNonVideo}
        onToggleShowSelfView={() => setShowSelfView((prev) => !prev)}
        onToggleHideNonVideo={() => setHideNonVideo((prev) => !prev)}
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

      {/* Incoming Chat Preview Popover (controlled by Chat ^ -> Show Chat Previews) */}
      {chatPreview && !chatOpen && (
        <button
          type="button"
          onClick={() => {
            const target = chatPreview.threadKey;
            setChatPreview(null);
            setActiveChatTarget(target);
            setUnreadByThread((prev) => ({ ...prev, [target]: 0 }));
            setChatOpen(true);
            setParticipantsOpen(false);
          }}
          className="fixed bottom-[82px] left-1/2 z-50 flex max-w-[340px] -translate-x-1/2 flex-col items-start gap-0.5 rounded-[10px] border border-[#2D3138] bg-[#1C1F24]/95 px-3.5 py-2 text-left text-white shadow-[0_12px_32px_rgba(0,0,0,0.5)] hover:bg-[#22252A] cursor-pointer"
        >
          <span className="flex items-center gap-1.5 text-[11px] font-semibold text-[#D1D5DB]">
            <span>{chatPreview.senderName}</span>
            {chatPreview.isDirect && (
              <span className="text-[10px] font-medium text-[#F87171]">(Direct Message)</span>
            )}
          </span>
          <span className="max-w-[300px] truncate text-[12px] text-[#E5E7EB]">
            {chatPreview.content}
          </span>
        </button>
      )}

      {/* Main Video Stage + Collapsible Side Panels */}
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <main className="relative min-w-0 flex-1 overflow-hidden bg-[#131619]">
          <ReactionsOverlay reactions={reactions} />
          {viewMode === "gallery" ? (
            <VideoGrid
              participants={participants}
              selfId={selfId}
              showSelfView={showSelfView}
              mirrorSelf={mirrorVideo}
              hideNonVideo={hideNonVideo}
              pinnedParticipantId={pinnedParticipantId}
              raisedHandIds={raisedHandIds}
              onTogglePin={handleTogglePin}
              onOpenParticipants={() => {
                setParticipantsOpen(true);
                setChatOpen(false);
              }}
              activeSpeakerIds={livekit.activeSpeakerIds}
              videoTracksByIdentity={livekit.videoTracksByIdentity}
              screenShare={livekit.screenShare}
            />
          ) : (
            <SpeakerView
              participants={participants}
              selfId={selfId}
              showSelfView={showSelfView}
              mirrorSelf={mirrorVideo}
              hideNonVideo={hideNonVideo}
              pinnedParticipantId={pinnedParticipantId}
              raisedHandIds={raisedHandIds}
              onTogglePin={handleTogglePin}
              onOpenParticipants={() => {
                setParticipantsOpen(true);
                setChatOpen(false);
              }}
              activeSpeakerIds={livekit.activeSpeakerIds}
              videoTracksByIdentity={livekit.videoTracksByIdentity}
              screenShare={livekit.screenShare}
            />
          )}
        </main>

        <ParticipantsPanel
          open={participantsOpen}
          participants={participants}
          waitingParticipants={waitingParticipants}
          selfId={selfId}
          isHost={isHost}
          inviteUrl={inviteUrl}
          allowUnmute={meeting.allow_unmute !== false}
          allowRename={meeting.allow_rename !== false}
          pinnedParticipantId={pinnedParticipantId}
          hostBusy={hostBusy}
          raisedHandIds={raisedHandIds}
          onClose={() => setParticipantsOpen(false)}
          onMuteParticipant={handleMuteParticipant}
          onRemoveParticipant={handleRemoveParticipant}
          onAdmitParticipant={handleAdmitParticipant}
          onLowerHand={handleLowerHand}
          onLowerAllHands={handleLowerAllHands}
          onMessageParticipant={handleOpenDirectChat}
          onTogglePin={handleTogglePin}
          onRenameParticipant={handleRenameParticipant}
          onOpenInvite={() => setInviteOpen(true)}
          onMuteAll={handleMuteAll}
        />

        <ChatPanel
          open={chatOpen}
          meetingTitle={meeting.title}
          messages={chatMessages}
          participants={participants}
          selfId={selfId}
          isHost={isHost}
          chatPermission={meeting.chat_permission ?? "everyone_and_direct"}
          activeTargetId={activeChatTarget}
          unreadByThread={unreadByThread}
          wsConnected={socketStatus === "connected"}
          hostBusy={hostBusy}
          onSelectTarget={(targetId) => {
            setActiveChatTarget(targetId);
            setUnreadByThread((prev) => ({ ...prev, [targetId]: 0 }));
          }}
          onSendMessage={handleSendChat}
          onUpdateChatPermission={(permission) =>
            handleUpdateSettings({ chat_permission: permission })
          }
          onClose={() => setChatOpen(false)}
        />
      </div>

      <VideoEffectsModal
        open={videoEffectsOpen}
        currentEffect={livekit.videoEffect ?? { mode: "none" }}
        livekitEnabled={session.livekit.enabled}
        onSelectEffect={livekit.applyVideoEffect}
        onClose={() => setVideoEffectsOpen(false)}
      />

      <MeetingSettingsModal
        open={settingsModalOpen}
        initialTab={settingsModalTab}
        audioDevices={livekit.audioDevices}
        speakerDevices={livekit.speakerDevices}
        videoDevices={livekit.videoDevices}
        selectedAudioDeviceId={livekit.selectedAudioDeviceId}
        selectedSpeakerDeviceId={livekit.selectedSpeakerDeviceId}
        selectedVideoDeviceId={livekit.selectedVideoDeviceId}
        mirrorVideo={mirrorVideo}
        showSelfView={showSelfView}
        hideNonVideo={hideNonVideo}
        currentEffect={livekit.videoEffect ?? { mode: "none" }}
        livekitEnabled={session.livekit.enabled}
        onSelectAudioDevice={livekit.switchAudioDevice}
        onSelectSpeakerDevice={livekit.switchSpeakerDevice}
        onSelectVideoDevice={livekit.switchVideoDevice}
        onToggleMirrorVideo={() => setMirrorVideo((prev) => !prev)}
        onToggleShowSelfView={() => setShowSelfView((prev) => !prev)}
        onToggleHideNonVideo={() => setHideNonVideo((prev) => !prev)}
        onSelectEffect={livekit.applyVideoEffect}
        onClose={() => setSettingsModalOpen(false)}
      />

      <InviteModal
        open={inviteOpen}
        meetingTitle={meeting.title}
        meetingCode={meeting.meeting_code}
        inviteUrl={inviteUrl}
        onClose={() => setInviteOpen(false)}
      />

      <ControlToolbar
        meeting={meeting}
        isMuted={isMuted}
        isVideoOn={isVideoOn}
        isHost={isHost}
        isScreenSharing={livekit.isScreenSharing}
        isBackgroundBlurred={livekit.videoEffect?.mode === "blur"}
        showSelfView={showSelfView}
        livekitEnabled={session.livekit.enabled}
        isMediaReady={livekit.isMediaReady}
        participantCount={participants.length}
        participantsOpen={participantsOpen}
        chatOpen={chatOpen}
        showChatPreviews={showChatPreviews}
        unreadChatCount={totalUnreadChat}
        handRaised={raisedHandIds.has(selfId)}
        audioDevices={livekit.audioDevices}
        speakerDevices={livekit.speakerDevices}
        videoDevices={livekit.videoDevices}
        selectedAudioDeviceId={livekit.selectedAudioDeviceId}
        selectedSpeakerDeviceId={livekit.selectedSpeakerDeviceId}
        selectedVideoDeviceId={livekit.selectedVideoDeviceId}
        hostBusy={hostBusy}
        onToggleMute={handleToggleMute}
        onToggleVideo={handleToggleVideo}
        onToggleBlur={() => {
          void livekit.applyVideoEffect({
            mode: livekit.videoEffect?.mode === "blur" ? "none" : "blur",
          });
        }}
        onToggleShowSelfView={() => setShowSelfView((prev) => !prev)}
        onSelectAudioDevice={livekit.switchAudioDevice}
        onSelectSpeakerDevice={livekit.switchSpeakerDevice}
        onSelectVideoDevice={livekit.switchVideoDevice}
        onOpenVideoEffects={() => setVideoEffectsOpen(true)}
        onOpenSettings={(tab) => {
          setSettingsModalTab(tab);
          setSettingsModalOpen(true);
        }}
        onOpenInvite={() => setInviteOpen(true)}
        onCopyInviteLink={() => void handleCopyInviteLink()}
        onToggleParticipants={() => {
          setParticipantsOpen((prev) => !prev);
          setChatOpen(false);
        }}
        onToggleChat={() => {
          setChatOpen((prev) => {
            const next = !prev;
            if (next) {
              setChatPreview(null);
              setUnreadByThread((u) => ({ ...u, [activeChatTarget]: 0 }));
            }
            return next;
          });
          setParticipantsOpen(false);
        }}
        onToggleChatPreviews={() => {
          setShowChatPreviews((prev) => {
            const next = !prev;
            if (!next) setChatPreview(null);
            return next;
          });
        }}
        onSendReaction={handleSendReaction}
        onToggleRaiseHand={handleToggleRaiseHand}
        onToggleScreenShare={livekit.toggleScreenShare}
        onUpdateSettings={handleUpdateSettings}
        onMuteAll={handleMuteAll}
        onLeaveMeeting={handleLeaveMeeting}
        onEndMeetingForAll={handleEndMeetingForAll}
      />
      </div>
    </AppShell>
  );
}
