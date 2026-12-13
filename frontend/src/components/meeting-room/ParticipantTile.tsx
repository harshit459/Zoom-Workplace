"use client";

import { useEffect, useRef } from "react";
import type { Track } from "livekit-client";
import { MicOff, Pin, PinOff, ShieldCheck } from "lucide-react";
import { getInitials } from "@/lib/formatters";
import type { ParticipantPublic } from "@/types/meeting";

interface ParticipantTileProps {
  participant: ParticipantPublic;
  isSelf: boolean;
  isActiveSpeaker: boolean;
  videoTrack?: Track;
  compact?: boolean;
  mirrorSelf?: boolean;
  isPinned?: boolean;
  isHandRaised?: boolean;
  fit?: "cover" | "contain";
  onTogglePin?: () => void;
}

export function ParticipantTile({
  participant,
  isSelf,
  isActiveSpeaker,
  videoTrack,
  compact = false,
  mirrorSelf = true,
  isPinned = false,
  isHandRaised = false,
  fit = "cover",
  onTogglePin,
}: ParticipantTileProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const showVideo = Boolean(videoTrack && participant.is_video_on);
  const videoKey = `${participant.id}-${videoTrack?.sid ?? "off"}`;

  useEffect(() => {
    const el = videoRef.current;
    if (!el || !videoTrack || !showVideo) return;
    videoTrack.attach(el);
    return () => {
      videoTrack.detach(el);
      el.srcObject = null;
    };
  }, [videoTrack, showVideo]);

  return (
    <div
      className={`group relative flex h-full w-full items-center justify-center overflow-hidden rounded-[8px] bg-[#22252A] transition-all ${
        fit === "contain"
          ? "border-0"
          : isActiveSpeaker && !isPinned
            ? "ring-2 ring-[#23B559]"
            : "border border-[#2D3138]"
      }`}
    >
      {/* Top-left Zoom Raised Hand / Pinned indicators (inside the video box) */}
      {(isHandRaised || isPinned) && (
        <div className="pointer-events-none absolute left-2.5 top-2.5 z-10 flex items-center gap-2">
          {isHandRaised && (
            <span
              role="img"
              aria-label={`${participant.display_name} raised hand`}
              className={`leading-none drop-shadow-[0_3px_10px_rgba(0,0,0,0.55)] ${
                compact ? "text-[20px]" : "text-[34px]"
              }`}
            >
              ✋
            </span>
          )}
          {isPinned && (
            <span className="inline-flex items-center gap-1 rounded-[6px] bg-[#131619]/75 px-2 py-1 text-[11px] font-medium text-[#E5E7EB] backdrop-blur-xs">
              <Pin className="h-3 w-3 text-[#60A5FA]" />
              <span>Pinned</span>
            </span>
          )}
        </div>
      )}
      {onTogglePin && (
        <button
          type="button"
          onClick={onTogglePin}
          aria-label={
            isPinned
              ? `Unpin ${participant.display_name}`
              : `Pin ${participant.display_name}`
          }
          className={`absolute right-2 top-2 z-10 inline-flex items-center gap-1 rounded-[6px] bg-[#131619]/80 px-2 py-1 text-[11px] font-medium text-white backdrop-blur-xs transition-opacity hover:bg-[#0E72ED] cursor-pointer ${
            isPinned ? "opacity-100" : "opacity-0 group-hover:opacity-100 focus:opacity-100"
          }`}
        >
          {isPinned ? (
            <>
              <PinOff className="h-3 w-3" />
              <span>Unpin</span>
            </>
          ) : (
            <>
              <Pin className="h-3 w-3" />
              <span>Pin</span>
            </>
          )}
        </button>
      )}
      {showVideo ? (
        <video
          key={videoKey}
          ref={videoRef}
          autoPlay
          playsInline
          muted={isSelf}
          className={`h-full w-full ${fit === "contain" ? "object-contain bg-[#131619]" : "object-contain sm:object-cover bg-[#131619]"} ${isSelf && mirrorSelf ? "-scale-x-100" : ""}`}
        />
      ) : (
        <div className="flex flex-col items-center justify-center gap-2">
          <span
            className={`flex items-center justify-center rounded-[14px] bg-[#4B5563] font-semibold text-white ${
              compact ? "h-12 w-12 text-[15px] rounded-[10px]" : "h-20 w-20 text-[26px]"
            }`}
          >
            {getInitials(participant.display_name)}
          </span>
        </div>
      )}

      {/* Bottom-left Zoom Name Pill */}
      <div className="absolute bottom-2 left-2 flex max-w-[calc(100%-16px)] items-center gap-1.5 rounded-[6px] bg-[#131619]/80 px-2 py-1 text-[12px] font-medium text-white">
        {participant.is_muted && (
          <MicOff className="h-3.5 w-3.5 shrink-0 text-[#E02828]" />
        )}
        <span className="truncate">
          {participant.display_name}
          {isSelf ? " (You)" : ""}
        </span>
        {participant.is_host && (
          <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-[#0E72ED]/30 px-1 py-0.5 text-[10px] font-semibold text-[#60A5FA]">
            <ShieldCheck className="h-2.5 w-2.5" />
            Host
          </span>
        )}
      </div>
    </div>
  );
}
