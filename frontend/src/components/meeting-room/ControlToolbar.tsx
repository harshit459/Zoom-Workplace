"use client";

import { useEffect, useRef, useState } from "react";
import {
  ChevronUp,
  Mic,
  MicOff,
  MonitorUp,
  Users,
  Video,
  VideoOff,
} from "lucide-react";
import { HostControls } from "@/components/meeting-room/HostControls";
import { LeaveMeetingDialog } from "@/components/meeting-room/LeaveMeetingDialog";

interface ControlToolbarProps {
  isMuted: boolean;
  isVideoOn: boolean;
  isHost: boolean;
  isScreenSharing: boolean;
  livekitEnabled: boolean;
  isMediaReady: boolean;
  participantCount: number;
  participantsOpen: boolean;
  audioDevices: MediaDeviceInfo[];
  videoDevices: MediaDeviceInfo[];
  selectedAudioDeviceId: string;
  selectedVideoDeviceId: string;
  hostBusy: boolean;
  onToggleMute: () => void;
  onToggleVideo: () => void;
  onSelectAudioDevice: (id: string) => void;
  onSelectVideoDevice: (id: string) => void;
  onToggleParticipants: () => void;
  onToggleScreenShare: () => void;
  onMuteAll: () => Promise<void>;
  onLeaveMeeting: () => void;
  onEndMeetingForAll: () => Promise<void>;
}

export function ControlToolbar({
  isMuted,
  isVideoOn,
  isHost,
  isScreenSharing,
  livekitEnabled,
  isMediaReady,
  participantCount,
  participantsOpen,
  audioDevices,
  videoDevices,
  selectedAudioDeviceId,
  selectedVideoDeviceId,
  hostBusy,
  onToggleMute,
  onToggleVideo,
  onSelectAudioDevice,
  onSelectVideoDevice,
  onToggleParticipants,
  onToggleScreenShare,
  onMuteAll,
  onLeaveMeeting,
  onEndMeetingForAll,
}: ControlToolbarProps) {
  const [audioMenuOpen, setAudioMenuOpen] = useState(false);
  const [videoMenuOpen, setVideoMenuOpen] = useState(false);
  const [leaveOpen, setLeaveOpen] = useState(false);

  const audioMenuRef = useRef<HTMLDivElement>(null);
  const videoMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onOutside = (e: MouseEvent) => {
      if (audioMenuRef.current && !audioMenuRef.current.contains(e.target as Node)) {
        setAudioMenuOpen(false);
      }
      if (videoMenuRef.current && !videoMenuRef.current.contains(e.target as Node)) {
        setVideoMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, []);

  return (
    <footer className="relative z-40 flex h-[68px] shrink-0 items-center justify-between border-t border-[#2D3138] bg-[#1C1F24] px-2.5 sm:px-5">
      {/* Left Group: Audio & Video with Device Selectors */}
      <div className="flex items-center gap-1 sm:gap-2">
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
            className="flex flex-col items-center justify-center gap-1 rounded-[8px] px-2.5 py-1.5 text-[#E5E7EB] transition-colors hover:bg-[#2D3138] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
          >
            {isMuted ? (
              <MicOff className="h-[19px] w-[19px] text-[#E02828]" />
            ) : (
              <Mic className="h-[19px] w-[19px]" />
            )}
            <span className="text-[11px] font-medium">{isMuted ? "Unmute" : "Mute"}</span>
          </button>
          <button
            type="button"
            onClick={() => setAudioMenuOpen((prev) => !prev)}
            aria-label="Select microphone"
            className="hidden h-10 w-5 items-center justify-center rounded-[6px] text-[#A0A6B1] hover:bg-[#2D3138] hover:text-white sm:flex cursor-pointer"
          >
            <ChevronUp className="h-3.5 w-3.5" />
          </button>

          {audioMenuOpen && (
            <div className="absolute bottom-[62px] left-0 z-40 w-[240px] rounded-[10px] border border-[#2D3138] bg-[#1C1F24] p-1.5 shadow-[0_12px_32px_rgba(0,0,0,0.45)]">
              <div className="px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-[#A0A6B1]">
                Select Microphone
              </div>
              {audioDevices.length === 0 ? (
                <div className="px-2.5 py-2 text-[12px] text-[#A0A6B1]">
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
            </div>
          )}
        </div>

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
            className="flex flex-col items-center justify-center gap-1 rounded-[8px] px-2.5 py-1.5 text-[#E5E7EB] transition-colors hover:bg-[#2D3138] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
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
            aria-label="Select camera"
            className="hidden h-10 w-5 items-center justify-center rounded-[6px] text-[#A0A6B1] hover:bg-[#2D3138] hover:text-white sm:flex cursor-pointer"
          >
            <ChevronUp className="h-3.5 w-3.5" />
          </button>

          {videoMenuOpen && (
            <div className="absolute bottom-[62px] left-0 z-40 w-[240px] rounded-[10px] border border-[#2D3138] bg-[#1C1F24] p-1.5 shadow-[0_12px_32px_rgba(0,0,0,0.45)]">
              <div className="px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-[#A0A6B1]">
                Select Camera
              </div>
              {videoDevices.length === 0 ? (
                <div className="px-2.5 py-2 text-[12px] text-[#A0A6B1]">
                  Default system camera
                </div>
              ) : (
                videoDevices.map((d, idx) => (
                  <button
                    key={d.deviceId || idx}
                    type="button"
                    onClick={() => {
                      onSelectVideoDevice(d.deviceId);
                      setVideoMenuOpen(false);
                    }}
                    className={`w-full truncate rounded-[7px] px-2.5 py-1.5 text-left text-[12px] transition-colors cursor-pointer ${
                      selectedVideoDeviceId === d.deviceId
                        ? "bg-[#0E72ED] text-white"
                        : "text-[#E5E7EB] hover:bg-[#2D3138]"
                    }`}
                  >
                    {d.label || `Camera ${idx + 1}`}
                  </button>
                ))
              )}
            </div>
          )}
        </div>
      </div>

      {/* Center Group: Participants, Share Screen, Host Controls */}
      <div className="flex items-center gap-1 sm:gap-2">
        <button
          type="button"
          onClick={onToggleParticipants}
          className={`flex flex-col items-center justify-center gap-1 rounded-[8px] px-3 py-1.5 transition-colors cursor-pointer ${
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
          <span className="text-[11px] font-medium">Participants</span>
        </button>

        <button
          type="button"
          disabled={!livekitEnabled || !isMediaReady}
          onClick={onToggleScreenShare}
          title={
            !livekitEnabled
              ? "Screen sharing requires LiveKit Cloud configuration"
              : !isMediaReady
                ? "Waiting for media room connection"
                : isScreenSharing
                  ? "Stop sharing screen"
                  : "Share screen"
          }
          className={`flex flex-col items-center justify-center gap-1 rounded-[8px] px-3 py-1.5 transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
            isScreenSharing
              ? "bg-[#23B559]/20 text-[#23B559]"
              : "text-[#E5E7EB] hover:bg-[#2D3138]"
          }`}
        >
          <MonitorUp className="h-[19px] w-[19px] text-[#23B559]" />
          <span className="whitespace-nowrap text-[10px] font-medium sm:text-[11px]">
            {isScreenSharing ? "Stop Share" : (
              <>
                <span className="sm:hidden">Share</span>
                <span className="hidden sm:inline">Share Screen</span>
              </>
            )}
          </span>
        </button>

        {isHost && (
          <HostControls
            onMuteAll={onMuteAll}
            onEndMeetingForAll={onEndMeetingForAll}
            busy={hostBusy}
          />
        )}
      </div>

      {/* Right Group: End / Leave */}
      <div className="relative">
        <button
          type="button"
          onClick={() => setLeaveOpen((prev) => !prev)}
          className="h-[36px] rounded-[8px] bg-[#E02828] px-4 text-[13px] font-semibold text-white transition-colors hover:bg-[#C81E1E] cursor-pointer"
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
