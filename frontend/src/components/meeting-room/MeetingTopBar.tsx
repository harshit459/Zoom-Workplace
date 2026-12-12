"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy, LayoutGrid, Maximize2, Minimize2, ShieldCheck, SquareUser, WifiOff } from "lucide-react";
import { formatMeetingCode } from "@/lib/formatters";
import type { SocketStatus } from "@/hooks/useMeetingSocket";
import type { MeetingSummary } from "@/types/meeting";

export type RoomViewMode = "gallery" | "speaker";

interface MeetingTopBarProps {
  meeting: MeetingSummary;
  viewMode: RoomViewMode;
  onChangeViewMode: (mode: RoomViewMode) => void;
  livekitEnabled: boolean;
  socketStatus: SocketStatus;
}

export function MeetingTopBar({
  meeting,
  viewMode,
  onChangeViewMode,
  livekitEnabled,
  socketStatus,
}: MeetingTopBarProps) {
  const [infoOpen, setInfoOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, []);

  useEffect(() => {
    if (!infoOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setInfoOpen(false);
      }
    };
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, [infoOpen]);

  const inviteUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/join/${meeting.invite_token}`
      : meeting.invite_url;

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Fullscreen may be blocked in embedded frames
    }
  };

  return (
    <header className="relative z-20 flex h-[48px] shrink-0 items-center justify-between border-b border-[#22252A] bg-[#131619] px-3 sm:px-4">
      {/* Left: Meeting Info Button & Title */}
      <div className="relative flex min-w-0 items-center gap-2" ref={popoverRef}>
        <button
          type="button"
          onClick={() => setInfoOpen((prev) => !prev)}
          aria-label="Meeting information"
          className="flex h-8 items-center gap-2 rounded-[8px] bg-[#1C1F24] px-2.5 text-[13px] font-medium text-white transition-colors hover:bg-[#2D3138] cursor-pointer"
        >
          <ShieldCheck className="h-4 w-4 shrink-0 text-[#23B559]" />
          <span className="max-w-[110px] truncate sm:max-w-[260px]">{meeting.title}</span>
        </button>

        {!livekitEnabled && (
          <span className="hidden items-center gap-1 rounded-[6px] bg-[#2D3138] px-2 py-0.5 text-[11px] font-medium text-[#D1D5DB] sm:inline-flex">
            Media Service Unavailable
          </span>
        )}

        {socketStatus === "reconnecting" && (
          <span
            title="Reconnecting to room..."
            className="inline-flex shrink-0 items-center gap-1 rounded-[6px] bg-[#92400E]/40 px-2 py-0.5 text-[11px] font-medium text-[#FCD34D]"
          >
            <WifiOff className="h-3 w-3" />
            <span className="hidden sm:inline">Reconnecting...</span>
          </span>
        )}

        {infoOpen && (
          <div className="absolute left-0 top-10 z-40 w-[300px] rounded-[12px] border border-[#2D3138] bg-[#1C1F24] p-4 text-[13px] text-white shadow-[0_12px_32px_rgba(0,0,0,0.45)]">
            <h3 className="text-[14px] font-semibold">{meeting.title}</h3>
            <div className="mt-3 space-y-2 text-[#A0A6B1]">
              <div className="flex justify-between">
                <span>Meeting ID</span>
                <span className="tabular-nums font-semibold text-white">
                  {formatMeetingCode(meeting.meeting_code)}
                </span>
              </div>
              <div className="flex justify-between">
                <span>Host</span>
                <span className="font-medium text-white">{meeting.host_display_name}</span>
              </div>
              <div className="pt-1">
                <span className="block text-[11px]">Invitation Link</span>
                <div className="mt-1 flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-[12px] text-[#2D8CFF]">
                    {inviteUrl}
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await navigator.clipboard.writeText(inviteUrl);
                        setCopied(true);
                        setTimeout(() => setCopied(false), 2000);
                      } catch {
                        // Ignore
                      }
                    }}
                    aria-label="Copy invitation link"
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[6px] border border-[#2D3138] bg-[#22252A] text-white hover:bg-[#2D3138] cursor-pointer"
                  >
                    {copied ? <Check className="h-3.5 w-3.5 text-[#23B559]" /> : <Copy className="h-3.5 w-3.5" />}
                  </button>
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(inviteUrl);
                  setCopied(true);
                  setTimeout(() => setCopied(false), 2000);
                } catch {
                  // Ignore
                }
              }}
              className="mt-3 flex h-[34px] w-full items-center justify-center gap-1.5 rounded-[8px] bg-[#0E72ED] text-[13px] font-medium text-white transition-colors hover:bg-[#0B5ED7] cursor-pointer"
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? "Invitation Copied" : "Copy Invitation Link"}
            </button>
          </div>
        )}
      </div>

      {/* Right: View Switcher & Fullscreen */}
      <div className="flex items-center gap-2">
        <div className="flex items-center rounded-[8px] bg-[#1C1F24] p-0.5 border border-[#2D3138]">
          <button
            type="button"
            aria-label="Gallery view"
            aria-pressed={viewMode === "gallery"}
            onClick={() => onChangeViewMode("gallery")}
            className={`flex items-center gap-1.5 rounded-[6px] px-2.5 py-1 text-[12px] font-medium transition-colors cursor-pointer ${
              viewMode === "gallery"
                ? "bg-[#2D3138] text-white"
                : "text-[#A0A6B1] hover:text-white"
            }`}
          >
            <LayoutGrid className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Gallery</span>
          </button>
          <button
            type="button"
            aria-label="Speaker view"
            aria-pressed={viewMode === "speaker"}
            onClick={() => onChangeViewMode("speaker")}
            className={`flex items-center gap-1.5 rounded-[6px] px-2.5 py-1 text-[12px] font-medium transition-colors cursor-pointer ${
              viewMode === "speaker"
                ? "bg-[#2D3138] text-white"
                : "text-[#A0A6B1] hover:text-white"
            }`}
          >
            <SquareUser className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Speaker</span>
          </button>
        </div>

        <button
          type="button"
          onClick={toggleFullscreen}
          aria-label={isFullscreen ? "Exit fullscreen" : "Enter fullscreen"}
          className="flex h-8 w-8 items-center justify-center rounded-[8px] bg-[#1C1F24] text-[#A0A6B1] transition-colors hover:bg-[#2D3138] hover:text-white cursor-pointer"
        >
          {isFullscreen ? (
            <Minimize2 className="h-4 w-4" />
          ) : (
            <Maximize2 className="h-4 w-4" />
          )}
        </button>
      </div>
    </header>
  );
}
