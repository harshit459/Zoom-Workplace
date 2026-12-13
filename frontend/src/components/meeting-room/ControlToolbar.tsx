"use client";

import { useEffect, useRef, useState } from "react";
import {
  Captions,
  Check,
  ChevronUp,
  CircleDot,
  Hand,
  Info,
  MessageSquare,
  Mic,
  MicOff,
  MonitorUp,
  MoreHorizontal,
  Settings,
  Smile,
  Sparkles,
  Users,
  Video,
  VideoOff,
} from "lucide-react";
import { CheckeredShieldIcon, HostControls } from "@/components/meeting-room/HostControls";
import { LeaveMeetingDialog } from "@/components/meeting-room/LeaveMeetingDialog";
import { REACTION_PRESETS } from "@/components/meeting-room/ReactionsOverlay";

import type { MeetingSummary, UpdateMeetingSettingsRequest } from "@/types/meeting";

interface ControlToolbarProps {
  meeting: MeetingSummary;
  isMuted: boolean;
  isVideoOn: boolean;
  isHost: boolean;
  isScreenSharing: boolean;
  isBackgroundBlurred: boolean;
  showSelfView: boolean;
  livekitEnabled: boolean;
  isMediaReady: boolean;
  participantCount: number;
  participantsOpen: boolean;
  chatOpen: boolean;
  showChatPreviews: boolean;
  unreadChatCount: number;
  handRaised: boolean;
  audioDevices: MediaDeviceInfo[];
  speakerDevices: MediaDeviceInfo[];
  videoDevices: MediaDeviceInfo[];
  selectedAudioDeviceId: string;
  selectedSpeakerDeviceId: string;
  selectedVideoDeviceId: string;
  hostBusy: boolean;
  onToggleMute: () => void;
  onToggleVideo: () => void;
  onToggleBlur: () => void;
  onToggleShowSelfView: () => void;
  onSelectAudioDevice: (id: string) => void;
  onSelectSpeakerDevice: (id: string) => void;
  onSelectVideoDevice: (id: string) => void;
  onOpenVideoEffects: () => void;
  onOpenSettings?: (tab: "audio" | "video" | "background") => void;
  onOpenInvite?: () => void;
  onCopyInviteLink?: () => void;
  onToggleParticipants: () => void;
  onToggleChat: () => void;
  onToggleChatPreviews: () => void;
  onSendReaction: (emoji: string) => void;
  onToggleRaiseHand: () => void;
  onToggleScreenShare: () => void;
  onUpdateSettings: (patch: UpdateMeetingSettingsRequest) => Promise<void>;
  onMuteAll: () => Promise<void>;
  onLeaveMeeting: () => void;
  onEndMeetingForAll: () => Promise<void>;
}

export function ControlToolbar({
  meeting,
  isMuted,
  isVideoOn,
  isHost,
  isScreenSharing,
  isBackgroundBlurred,
  showSelfView,
  livekitEnabled,
  isMediaReady,
  participantCount,
  participantsOpen,
  chatOpen,
  showChatPreviews,
  unreadChatCount,
  handRaised,
  audioDevices,
  speakerDevices,
  videoDevices,
  selectedAudioDeviceId,
  selectedSpeakerDeviceId,
  selectedVideoDeviceId,
  hostBusy,
  onToggleMute,
  onToggleVideo,
  onToggleBlur,
  onToggleShowSelfView,
  onSelectAudioDevice,
  onSelectSpeakerDevice,
  onSelectVideoDevice,
  onOpenVideoEffects,
  onOpenSettings,
  onOpenInvite,
  onCopyInviteLink,
  onToggleParticipants,
  onToggleChat,
  onToggleChatPreviews,
  onSendReaction,
  onToggleRaiseHand,
  onToggleScreenShare,
  onUpdateSettings,
  onMuteAll,
  onLeaveMeeting,
  onEndMeetingForAll,
}: ControlToolbarProps) {
  const [audioMenuOpen, setAudioMenuOpen] = useState(false);
  const [videoMenuOpen, setVideoMenuOpen] = useState(false);
  const [participantsMenuOpen, setParticipantsMenuOpen] = useState(false);
  const [chatMenuOpen, setChatMenuOpen] = useState(false);
  const [reactMenuOpen, setReactMenuOpen] = useState(false);
  const [shareMenuOpen, setShareMenuOpen] = useState(false);
  const [hostToolsRequest, setHostToolsRequest] = useState<{
    view: "root" | "share";
    nonce: number;
  } | null>(null);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [speakerTestNotice, setSpeakerTestNotice] = useState<string | null>(null);

  const playSpeakerTest = () => {
    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) {
        setSpeakerTestNotice("AudioContext unavailable in this browser.");
        return;
      }
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(523.25, ctx.currentTime);
      osc.frequency.setValueAtTime(659.25, ctx.currentTime + 0.16);
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.42);
      setSpeakerTestNotice("Playing test tone...");
      setTimeout(() => {
        setSpeakerTestNotice(null);
        void ctx.close();
      }, 600);
    } catch {
      setSpeakerTestNotice("Unable to play speaker test.");
    }
  };

  const audioMenuRef = useRef<HTMLDivElement>(null);
  const videoMenuRef = useRef<HTMLDivElement>(null);
  const participantsMenuRef = useRef<HTMLDivElement>(null);
  const chatMenuRef = useRef<HTMLDivElement>(null);
  const reactMenuRef = useRef<HTMLDivElement>(null);
  const shareMenuRef = useRef<HTMLDivElement>(null);
  const moreMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (audioMenuRef.current && !audioMenuRef.current.contains(target)) {
        setAudioMenuOpen(false);
      }
      if (videoMenuRef.current && !videoMenuRef.current.contains(target)) {
        setVideoMenuOpen(false);
      }
      if (participantsMenuRef.current && !participantsMenuRef.current.contains(target)) {
        setParticipantsMenuOpen(false);
      }
      if (chatMenuRef.current && !chatMenuRef.current.contains(target)) {
        setChatMenuOpen(false);
      }
      if (reactMenuRef.current && !reactMenuRef.current.contains(target)) {
        setReactMenuOpen(false);
      }
      if (shareMenuRef.current && !shareMenuRef.current.contains(target)) {
        setShareMenuOpen(false);
      }
      if (moreMenuRef.current && !moreMenuRef.current.contains(target)) {
        setMoreMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, []);

  return (
    <footer className="relative z-40 flex h-[68px] shrink-0 items-center justify-between border-t border-[#2D3138] bg-[#1C1F24] px-1.5 sm:px-5">
      {/* Left Group: Audio & Video with Device Selectors */}
      <div className="flex items-center gap-0.5 sm:gap-2">
        {/* Audio */}
        <div className="relative flex items-center" ref={audioMenuRef}>
          <button
            type="button"
            disabled={livekitEnabled && !isMediaReady}
            title={
              livekitEnabled && !isMediaReady
                ? "Waiting for media room connection"
                : undefined
            }
            onClick={onToggleMute}
            className="flex flex-col items-center justify-center gap-1 rounded-[8px] px-2 py-1.5 text-[#E5E7EB] transition-colors hover:bg-[#2D3138] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed sm:px-2.5"
          >
            {isMuted ? (
              <MicOff className="h-[19px] w-[19px] text-[#E02828]" />
            ) : (
              <Mic className="h-[19px] w-[19px]" />
            )}
            <span className="text-[10px] font-medium sm:text-[11px]">
              {isMuted ? "Unmute" : "Mute"}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setAudioMenuOpen((prev) => !prev)}
            aria-label="Audio settings"
            className="hidden h-10 w-5 items-center justify-center rounded-[6px] text-[#A0A6B1] hover:bg-[#2D3138] hover:text-white sm:flex cursor-pointer"
          >
            <ChevronUp className="h-3.5 w-3.5" />
          </button>

          {audioMenuOpen && (
            <div className="fixed inset-x-3 bottom-[68px] z-50 max-h-[calc(100dvh-140px)] overflow-y-auto rounded-[10px] border border-[#2D3138] bg-[#1C1F24] p-1.5 shadow-[0_12px_32px_rgba(0,0,0,0.45)] sm:absolute sm:inset-x-auto sm:bottom-[62px] sm:left-0 sm:w-[260px]">
              <div className="px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-[#A0A6B1]">
                Select a Microphone
              </div>
              {audioDevices.length === 0 ? (
                <div className="px-2.5 py-1.5 text-[12px] text-[#A0A6B1]">
                  Default system microphone
                </div>
              ) : (
                audioDevices.map((d, idx) => (
                  <button
                    key={d.deviceId || idx}
                    type="button"
                    onClick={() => {
                      onSelectAudioDevice(d.deviceId);
                      setAudioMenuOpen(false);
                    }}
                    className={`w-full truncate rounded-[7px] px-2.5 py-1.5 text-left text-[12px] transition-colors cursor-pointer ${
                      selectedAudioDeviceId === d.deviceId
                        ? "bg-[#0E72ED] text-white"
                        : "text-[#E5E7EB] hover:bg-[#2D3138]"
                    }`}
                  >
                    {d.label || `Microphone ${idx + 1}`}
                  </button>
                ))
              )}

              <div className="my-1 border-t border-[#2D3138]" />
              <div className="px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-[#A0A6B1]">
                Select a Speaker
              </div>
              {speakerDevices.length === 0 ? (
                <div className="px-2.5 py-1.5 text-[12px] text-[#A0A6B1]">
                  Default system speaker
                </div>
              ) : (
                speakerDevices.map((d, idx) => (
                  <button
                    key={d.deviceId || idx}
                    type="button"
                    onClick={() => {
                      onSelectSpeakerDevice(d.deviceId);
                      setAudioMenuOpen(false);
                    }}
                    className={`w-full truncate rounded-[7px] px-2.5 py-1.5 text-left text-[12px] transition-colors cursor-pointer ${
                      selectedSpeakerDeviceId === d.deviceId
                        ? "bg-[#0E72ED] text-white"
                        : "text-[#E5E7EB] hover:bg-[#2D3138]"
                    }`}
                  >
                    {d.label || `Speaker ${idx + 1}`}
                  </button>
                ))
              )}

              <div className="my-1 border-t border-[#2D3138]" />
              <button
                type="button"
                onClick={playSpeakerTest}
                className="w-full rounded-[7px] px-2.5 py-1.5 text-left text-[12px] font-medium text-[#2D8CFF] hover:bg-[#2D3138] cursor-pointer"
              >
                {speakerTestNotice ?? "Test Speaker"}
              </button>
              {onOpenSettings && (
                <button
                  type="button"
                  onClick={() => {
                    setAudioMenuOpen(false);
                    onOpenSettings("audio");
                  }}
                  className="w-full rounded-[7px] px-2.5 py-1.5 text-left text-[12px] text-[#E5E7EB] hover:bg-[#2D3138] cursor-pointer"
                >
                  Audio Settings...
                </button>
              )}
            </div>
          )}
        </div>

        {/* Video */}
        <div className="relative flex items-center" ref={videoMenuRef}>
          <button
            type="button"
            disabled={livekitEnabled && !isMediaReady}
            title={
              livekitEnabled && !isMediaReady
                ? "Waiting for media room connection"
                : undefined
            }
            onClick={onToggleVideo}
            className="flex flex-col items-center justify-center gap-1 rounded-[8px] px-2 py-1.5 text-[#E5E7EB] transition-colors hover:bg-[#2D3138] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed sm:px-2.5"
          >
            {isVideoOn ? (
              <Video className="h-[19px] w-[19px]" />
            ) : (
              <VideoOff className="h-[19px] w-[19px] text-[#E02828]" />
            )}
            <span className="whitespace-nowrap text-[10px] font-medium sm:text-[11px]">
              {isVideoOn ? (
                <>
                  <span className="sm:hidden">Video</span>
                  <span className="hidden sm:inline">Stop Video</span>
                </>
              ) : (
                <>
                  <span className="sm:hidden">Video</span>
                  <span className="hidden sm:inline">Start Video</span>
                </>
              )}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setVideoMenuOpen((prev) => !prev)}
            aria-label="Video settings"
            className="hidden h-10 w-5 items-center justify-center rounded-[6px] text-[#A0A6B1] hover:bg-[#2D3138] hover:text-white sm:flex cursor-pointer"
          >
            <ChevronUp className="h-3.5 w-3.5" />
          </button>

          {videoMenuOpen && (
            <div className="fixed inset-x-3 bottom-[68px] z-50 max-h-[calc(100dvh-140px)] overflow-y-auto rounded-[12px] border border-[#2D3138] bg-[#1C1F24] p-2 shadow-[0_12px_32px_rgba(0,0,0,0.5)] sm:absolute sm:inset-x-auto sm:bottom-[62px] sm:left-0 sm:w-[264px]">
              <div className="px-2 py-1 text-[12px] font-semibold text-white">
                Select a camera
              </div>
              {videoDevices.length === 0 ? (
                <div className="flex items-center gap-2 px-2 py-1.5 text-[12px] text-[#D1D5DB]">
                  <Check className="h-3.5 w-3.5 text-white" />
                  <span>Default system camera</span>
                </div>
              ) : (
                videoDevices.map((d, idx) => {
                  const selected =
                    selectedVideoDeviceId === d.deviceId ||
                    (!selectedVideoDeviceId && idx === 0);
                  return (
                    <button
                      key={d.deviceId || idx}
                      type="button"
                      onClick={() => {
                        onSelectVideoDevice(d.deviceId);
                        setVideoMenuOpen(false);
                      }}
                      className="flex w-full items-center gap-2 rounded-[7px] px-2 py-1.5 text-left text-[12px] text-[#E5E7EB] transition-colors hover:bg-[#2D3138] cursor-pointer"
                    >
                      <Check
                        className={`h-3.5 w-3.5 shrink-0 ${
                          selected ? "opacity-100 text-white" : "opacity-0"
                        }`}
                      />
                      <span className="truncate">{d.label || `Camera ${idx + 1}`}</span>
                    </button>
                  );
                })
              )}

              <div className="my-1.5 border-t border-[#2D3138]" />

              <button
                type="button"
                role="switch"
                aria-checked={isBackgroundBlurred}
                onClick={onToggleBlur}
                className="flex w-full items-center justify-between rounded-[7px] px-2 py-1.5 text-[13px] text-[#E5E7EB] hover:bg-[#2D3138] cursor-pointer"
              >
                <span>Blur my background</span>
                <span
                  className={`inline-flex h-[20px] w-[36px] items-center rounded-full p-0.5 transition-colors ${
                    isBackgroundBlurred ? "bg-[#0E72ED] justify-end" : "bg-[#68687B] justify-start"
                  }`}
                >
                  <span className="h-4 w-4 rounded-full bg-white" />
                </span>
              </button>

              <button
                type="button"
                role="switch"
                aria-checked={showSelfView}
                onClick={onToggleShowSelfView}
                className="flex w-full items-center justify-between rounded-[7px] px-2 py-1.5 text-[13px] text-[#E5E7EB] hover:bg-[#2D3138] cursor-pointer"
              >
                <span>Show self view</span>
                <span
                  className={`inline-flex h-[20px] w-[36px] items-center rounded-full p-0.5 transition-colors ${
                    showSelfView ? "bg-[#0E72ED] justify-end" : "bg-[#68687B] justify-start"
                  }`}
                >
                  <span className="h-4 w-4 rounded-full bg-white" />
                </span>
              </button>

              <div className="my-1.5 border-t border-[#2D3138]" />
              <button
                type="button"
                onClick={() => {
                  setVideoMenuOpen(false);
                  if (onOpenSettings) onOpenSettings("background");
                  else onOpenVideoEffects();
                }}
                className="flex w-full items-center gap-2 rounded-[7px] px-2 py-1.5 text-left text-[13px] text-[#E5E7EB] hover:bg-[#2D3138] cursor-pointer"
              >
                <Sparkles className="h-3.5 w-3.5 text-[#2D8CFF]" />
                Choose Background...
              </button>
              {onOpenSettings && (
                <button
                  type="button"
                  onClick={() => {
                    setVideoMenuOpen(false);
                    onOpenSettings("video");
                  }}
                  className="flex w-full items-center gap-2 rounded-[7px] px-2 py-1.5 text-left text-[13px] text-[#E5E7EB] hover:bg-[#2D3138] cursor-pointer"
                >
                  <Settings className="h-3.5 w-3.5 text-[#A0A6B1]" />
                  Video Settings...
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Center Group: Participants, Chat, React, Share, Host tools, More */}
      <div className="flex items-center gap-0.5 sm:gap-1.5">
        <div className="relative flex items-center" ref={participantsMenuRef}>
          <button
            type="button"
            onClick={onToggleParticipants}
            className={`flex flex-col items-center justify-center gap-1 rounded-[8px] px-2 py-1.5 transition-colors cursor-pointer sm:px-2.5 ${
              participantsOpen
                ? "bg-[#2D3138] text-white"
                : "text-[#E5E7EB] hover:bg-[#2D3138]"
            }`}
          >
            <span className="relative">
              <Users className="h-[19px] w-[19px]" />
              <span className="absolute -right-3 -top-1.5 rounded-full bg-[#2D3138] px-1 text-[10px] font-semibold text-white">
                {participantCount}
              </span>
            </span>
            <span className="text-[10px] font-medium sm:text-[11px]">Participants</span>
          </button>
          <button
            type="button"
            onClick={() => setParticipantsMenuOpen((prev) => !prev)}
            aria-label="Participants options"
            aria-expanded={participantsMenuOpen}
            aria-haspopup="menu"
            className="hidden h-10 w-5 items-center justify-center rounded-[6px] text-[#A0A6B1] hover:bg-[#2D3138] hover:text-white sm:flex cursor-pointer"
          >
            <ChevronUp className="h-3.5 w-3.5" />
          </button>

          {participantsMenuOpen && (
            <div
              role="menu"
              aria-label="Participants options"
              className="fixed inset-x-3 bottom-[68px] z-50 rounded-[10px] border border-[#2D3138] bg-[#1C1F24] p-1.5 shadow-[0_12px_32px_rgba(0,0,0,0.5)] sm:absolute sm:inset-x-auto sm:bottom-[62px] sm:left-1/2 sm:w-[204px] sm:-translate-x-1/2"
            >
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setParticipantsMenuOpen(false);
                  onOpenInvite?.();
                }}
                className="flex w-full items-center gap-2 rounded-[7px] px-2.5 py-1.5 text-left text-[12px] text-[#E5E7EB] transition-colors hover:bg-[#2D3138] cursor-pointer"
              >
                <span>Invite...</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setParticipantsMenuOpen(false);
                  onCopyInviteLink?.();
                }}
                className="flex w-full items-center gap-2 rounded-[7px] px-2.5 py-1.5 text-left text-[12px] text-[#E5E7EB] transition-colors hover:bg-[#2D3138] cursor-pointer"
              >
                <span>Copy invite link</span>
              </button>
              {isHost && (
                <>
                  <div className="my-1 border-t border-[#2D3138]" />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setParticipantsMenuOpen(false);
                      setHostToolsRequest({ view: "root", nonce: Date.now() });
                    }}
                    className="flex w-full items-center gap-2 rounded-[7px] px-2.5 py-1.5 text-left text-[12px] text-[#E5E7EB] transition-colors hover:bg-[#2D3138] cursor-pointer"
                  >
                    <span>Host tools for participants</span>
                  </button>
                </>
              )}
            </div>
          )}
        </div>

        <div className="relative hidden items-center sm:flex" ref={chatMenuRef}>
          <button
            type="button"
            onClick={onToggleChat}
            className={`flex flex-col items-center justify-center gap-1 rounded-[8px] px-2 py-1.5 transition-colors cursor-pointer sm:px-2.5 ${
              chatOpen
                ? "bg-[#2D3138] text-white"
                : "text-[#E5E7EB] hover:bg-[#2D3138]"
            }`}
          >
            <span className="relative">
              <MessageSquare className="h-[19px] w-[19px]" />
              {unreadChatCount > 0 && (
                <span className="absolute -right-2.5 -top-1.5 rounded-full bg-[#0E72ED] px-1 text-[10px] font-semibold text-white">
                  {unreadChatCount}
                </span>
              )}
            </span>
            <span className="text-[10px] font-medium sm:text-[11px]">Chat</span>
          </button>
          <button
            type="button"
            onClick={() => setChatMenuOpen((prev) => !prev)}
            aria-label="Chat options"
            aria-expanded={chatMenuOpen}
            aria-haspopup="menu"
            className="hidden h-10 w-5 items-center justify-center rounded-[6px] text-[#A0A6B1] hover:bg-[#2D3138] hover:text-white sm:flex cursor-pointer"
          >
            <ChevronUp className="h-3.5 w-3.5" />
          </button>

          {chatMenuOpen && (
            <div
              role="menu"
              aria-label="Chat options"
              className="fixed inset-x-3 bottom-[68px] z-50 rounded-[10px] border border-[#2D3138] bg-[#1C1F24] p-1.5 shadow-[0_12px_32px_rgba(0,0,0,0.5)] sm:absolute sm:inset-x-auto sm:bottom-[62px] sm:left-1/2 sm:w-[204px] sm:-translate-x-1/2"
            >
              <button
                type="button"
                role="menuitemcheckbox"
                aria-checked={showChatPreviews}
                onClick={() => {
                  onToggleChatPreviews();
                  setChatMenuOpen(false);
                }}
                className="flex w-full items-center gap-2 rounded-[7px] px-2.5 py-1.5 text-left text-[12px] text-[#E5E7EB] transition-colors hover:bg-[#2D3138] cursor-pointer"
              >
                <Check
                  className={`h-3.5 w-3.5 shrink-0 text-[#2D8CFF] ${
                    showChatPreviews ? "opacity-100" : "opacity-0"
                  }`}
                />
                <span>Show Chat Previews</span>
              </button>
            </div>
          )}
        </div>

        {/* React & Raise Hand */}
        <div className="relative" ref={reactMenuRef}>
          {handRaised && !reactMenuOpen && (
            <button
              type="button"
              onClick={onToggleRaiseHand}
              aria-label="Lower hand"
              className="absolute bottom-[62px] left-1/2 z-40 flex -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-full border border-[#3A3F47] bg-[#1C1F24]/95 px-3 py-1.5 text-[12px] font-medium text-[#FCD34D] shadow-[0_8px_24px_rgba(0,0,0,0.45)] transition-colors hover:bg-[#2D3138] cursor-pointer"
            >
              <Hand className="h-3.5 w-3.5" />
              <span>Lower hand</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setReactMenuOpen((prev) => !prev)}
            className={`flex flex-col items-center justify-center gap-1 rounded-[8px] px-2 py-1.5 transition-colors cursor-pointer sm:px-2.5 ${
              reactMenuOpen || handRaised
                ? "bg-[#2D3138] text-[#FCD34D]"
                : "text-[#E5E7EB] hover:bg-[#2D3138]"
            }`}
          >
            <Smile className="h-[19px] w-[19px]" />
            <span className="text-[10px] font-medium sm:text-[11px]">React</span>
          </button>

          {reactMenuOpen && (
            <div className="fixed inset-x-3 bottom-[68px] z-50 rounded-[12px] border border-[#2D3138] bg-[#1C1F24] p-2 shadow-[0_12px_32px_rgba(0,0,0,0.45)] sm:absolute sm:inset-x-auto sm:bottom-[62px] sm:left-1/2 sm:w-[264px] sm:-translate-x-1/2">
              <div className="flex items-center justify-between gap-1 pb-2">
                {REACTION_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    title={preset.label}
                    aria-label={preset.label}
                    onClick={() => {
                      onSendReaction(preset.emoji);
                      setReactMenuOpen(false);
                    }}
                    className="flex h-9 w-9 items-center justify-center rounded-[8px] text-[20px] transition-colors hover:bg-[#2D3138] cursor-pointer"
                  >
                    {preset.emoji}
                  </button>
                ))}
              </div>
              <div className="border-t border-[#2D3138] pt-2">
                <button
                  type="button"
                  onClick={() => {
                    onToggleRaiseHand();
                    setReactMenuOpen(false);
                  }}
                  className={`flex w-full items-center justify-center gap-2 rounded-[8px] px-3 py-2 text-[12px] font-medium transition-colors cursor-pointer ${
                    handRaised
                      ? "bg-[#F59E0B]/20 text-[#FCD34D]"
                      : "bg-[#22252A] text-white hover:bg-[#2D3138]"
                  }`}
                >
                  <Hand className="h-4 w-4" />
                  {handRaised ? "Lower Hand" : "Raise Hand"}
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="relative hidden items-center sm:flex" ref={shareMenuRef}>
          <button
            type="button"
            disabled={!livekitEnabled || !isMediaReady || (!isHost && meeting.allow_screen_share === false)}
            onClick={onToggleScreenShare}
            title={
              !isHost && meeting.allow_screen_share === false
                ? "Screen sharing is disabled by the host"
                : !livekitEnabled
                  ? "Screen sharing requires LiveKit Cloud configuration"
                  : !isMediaReady
                    ? "Waiting for media room connection"
                    : isScreenSharing
                      ? "Stop sharing screen"
                      : "Share screen"
            }
            className={`flex flex-col items-center justify-center gap-1 rounded-[8px] px-2 py-1.5 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed sm:px-2.5 ${
              isScreenSharing
                ? "bg-[#23B559]/20 text-[#23B559]"
                : "text-[#E5E7EB] hover:bg-[#2D3138]"
            }`}
          >
            <MonitorUp className="h-[19px] w-[19px] text-[#23B559]" />
            <span className="whitespace-nowrap text-[10px] font-medium sm:text-[11px]">
              {isScreenSharing ? "Stop Share" : "Share"}
            </span>
          </button>
          {isHost && (
            <>
              <button
                type="button"
                onClick={() => setShareMenuOpen((prev) => !prev)}
                aria-label="Share options"
                aria-expanded={shareMenuOpen}
                aria-haspopup="menu"
                className="hidden h-10 w-5 items-center justify-center rounded-[6px] text-[#A0A6B1] hover:bg-[#2D3138] hover:text-white sm:flex cursor-pointer"
              >
                <ChevronUp className="h-3.5 w-3.5" />
              </button>

              {shareMenuOpen && (
                <div
                  role="menu"
                  aria-label="Share options"
                  className="fixed inset-x-3 bottom-[68px] z-50 rounded-[10px] border border-[#2D3138] bg-[#1C1F24] p-1.5 shadow-[0_12px_32px_rgba(0,0,0,0.5)] sm:absolute sm:inset-x-auto sm:bottom-[62px] sm:left-1/2 sm:w-[204px] sm:-translate-x-1/2"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setShareMenuOpen(false);
                      setHostToolsRequest({ view: "share", nonce: Date.now() });
                    }}
                    className="flex w-full items-center gap-2 rounded-[7px] px-2.5 py-1.5 text-left text-[12px] text-[#E5E7EB] transition-colors hover:bg-[#2D3138] cursor-pointer"
                  >
                    <span>Host tools for share</span>
                  </button>
                </div>
              )}
            </>
          )}
        </div>

        {isHost && (
          <HostControls
            meeting={meeting}
            onUpdateSettings={onUpdateSettings}
            onMuteAll={onMuteAll}
            onEndMeetingForAll={onEndMeetingForAll}
            busy={hostBusy}
            hideTrigger
            externalOpenRequest={hostToolsRequest}
          />
        )}

        {/* More Menu (visible on all viewports including 375x812 mobile) */}
        <div className="relative" ref={moreMenuRef}>
          <button
            type="button"
            onClick={() => setMoreMenuOpen((prev) => !prev)}
            className={`flex flex-col items-center justify-center gap-1 rounded-[8px] px-2 py-1.5 transition-colors cursor-pointer sm:px-2.5 ${
              moreMenuOpen ? "bg-[#2D3138] text-white" : "text-[#E5E7EB] hover:bg-[#2D3138]"
            }`}
          >
            <span className="relative">
              <MoreHorizontal className="h-[19px] w-[19px]" />
              {unreadChatCount > 0 && (
                <span className="absolute -right-2.5 -top-1.5 rounded-full bg-[#0E72ED] px-1 text-[10px] font-semibold text-white sm:hidden">
                  {unreadChatCount}
                </span>
              )}
            </span>
            <span className="text-[10px] font-medium sm:text-[11px]">More</span>
          </button>

          {moreMenuOpen && (
            <div className="fixed inset-x-3 bottom-[68px] z-50 max-h-[calc(100dvh-140px)] overflow-y-auto rounded-[12px] border border-[#2D3138] bg-[#1C1F24] p-3 shadow-[0_16px_40px_rgba(0,0,0,0.55)] sm:absolute sm:inset-x-auto sm:bottom-[62px] sm:right-0 sm:w-[276px]">
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  disabled={!livekitEnabled || !isMediaReady || (!isHost && meeting.allow_screen_share === false)}
                  onClick={() => {
                    setMoreMenuOpen(false);
                    onToggleScreenShare();
                  }}
                  className={`flex flex-col items-center justify-center gap-1.5 rounded-[8px] px-2 py-2.5 text-center text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed sm:hidden ${
                    isScreenSharing
                      ? "bg-[#23B559]/20 text-[#23B559]"
                      : "text-white hover:bg-[#2D3138]"
                  }`}
                >
                  <MonitorUp className="h-[18px] w-[18px] text-[#23B559]" />
                  <span>{isScreenSharing ? "Stop Share" : "Share"}</span>
                </button>
                {isHost && (
                  <button
                    type="button"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setHostToolsRequest({ view: "root", nonce: Date.now() });
                    }}
                    className="flex flex-col items-center justify-center gap-1.5 rounded-[8px] px-2 py-2.5 text-center text-[11px] font-medium text-white hover:bg-[#2D3138] cursor-pointer"
                  >
                    <CheckeredShieldIcon className="h-[19px] w-[19px] text-white" />
                    <span>Host tools</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    if (onOpenSettings) onOpenSettings("video");
                    else onOpenVideoEffects();
                  }}
                  className="flex flex-col items-center justify-center gap-1.5 rounded-[8px] px-2 py-2.5 text-center text-[11px] font-medium text-white hover:bg-[#2D3138] cursor-pointer"
                >
                  <Settings className="h-[18px] w-[18px] text-[#E5E7EB]" />
                  <span>Settings</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    onToggleParticipants();
                  }}
                  className="flex flex-col items-center justify-center gap-1.5 rounded-[8px] px-2 py-2.5 text-center text-[11px] font-medium text-white hover:bg-[#2D3138] cursor-pointer"
                >
                  <Info className="h-[18px] w-[18px] text-[#E5E7EB]" />
                  <span>Participants</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMoreMenuOpen(false);
                    onToggleChat();
                  }}
                  className="flex flex-col items-center justify-center gap-1.5 rounded-[8px] px-2 py-2.5 text-center text-[11px] font-medium text-white hover:bg-[#2D3138] cursor-pointer"
                >
                  <span className="relative">
                    <MessageSquare className="h-[18px] w-[18px] text-[#E5E7EB]" />
                    {unreadChatCount > 0 && (
                      <span className="absolute -right-2.5 -top-1.5 rounded-full bg-[#0E72ED] px-1 text-[10px] font-semibold text-white">
                        {unreadChatCount}
                      </span>
                    )}
                  </span>
                  <span>Chat</span>
                </button>
                <div
                  title="Requires LiveKit Egress setup (see docs/backend-contracts-handoff.md)"
                  className="flex flex-col items-center justify-center gap-1.5 rounded-[8px] px-2 py-2.5 text-center text-[11px] text-[#68687B]"
                >
                  <CircleDot className="h-[18px] w-[18px]" />
                  <span>Record</span>
                </div>
                <div
                  title="Requires STT LiveKit Agent setup (see docs/backend-contracts-handoff.md)"
                  className="flex flex-col items-center justify-center gap-1.5 rounded-[8px] px-2 py-2.5 text-center text-[11px] text-[#68687B]"
                >
                  <Captions className="h-[18px] w-[18px]" />
                  <span>Captions</span>
                </div>
              </div>
              <div className="mt-2.5 border-t border-[#2D3138] pt-2 text-[11px] text-[#68687B]">
                Record &amp; Captions require backend Egress/STT config
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Right Group: End / Leave */}
      <div className="relative shrink-0">
        <button
          type="button"
          onClick={() => setLeaveOpen((prev) => !prev)}
          className="h-[34px] shrink-0 rounded-[8px] bg-[#E02828] px-2.5 text-[12px] font-semibold text-white transition-colors hover:bg-[#C81E1E] cursor-pointer sm:h-[36px] sm:px-4 sm:text-[13px]"
        >
          {isHost ? "End" : "Leave"}
        </button>

        <LeaveMeetingDialog
          open={leaveOpen}
          isHost={isHost}
          busy={hostBusy}
          onClose={() => setLeaveOpen(false)}
          onLeaveMeeting={() => {
            setLeaveOpen(false);
            onLeaveMeeting();
          }}
          onEndMeetingForAll={async () => {
            setLeaveOpen(false);
            await onEndMeetingForAll();
          }}
        />
      </div>
    </footer>
  );
}
