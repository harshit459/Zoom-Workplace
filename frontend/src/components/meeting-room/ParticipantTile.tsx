"use client";

import { useEffect, useRef } from "react";
import type { Track } from "livekit-client";
import { MicOff, ShieldCheck } from "lucide-react";
import { getInitials } from "@/lib/formatters";
import type { ParticipantPublic } from "@/types/meeting";

interface ParticipantTileProps {
  participant: ParticipantPublic;
  isSelf: boolean;
  isActiveSpeaker: boolean;
  videoTrack?: Track;
  compact?: boolean;
}

export function ParticipantTile({
  participant,
  isSelf,
  isActiveSpeaker,
  videoTrack,
  compact = false,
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
      className={`relative flex h-full w-full items-center justify-center overflow-hidden rounded-[8px] bg-[#22252A] transition-all ${
        isActiveSpeaker
          ? "ring-2 ring-[#23B559]"
          : "border border-[#2D3138]"
      }`}
    >
      {showVideo ? (
        <video
          key={videoKey}
          ref={videoRef}
          autoPlay
          playsInline
          muted={isSelf}
          className={`h-full w-full object-cover ${isSelf ? "-scale-x-100" : ""}`}
        />
      ) : (
        <div className="flex flex-col items-center justify-center gap-2">
          <span
            className={`flex items-center justify-center rounded-full bg-[#2D3138] font-semibold text-white ${
              compact ? "h-12 w-12 text-[15px]" : "h-20 w-20 text-[24px]"
            }`}
          >
            {getInitials(participant.display_name)}
          </span>
        </div>
      )}

      {/* Bottom-left Zoom Name Pill */}
      <div className="absolute bottom-2 left-2 flex max-w-[calc(100%-16px)] items-center gap-1.5 rounded-[6px] bg-[#131619]/75 px-2 py-1 text-[12px] font-medium text-white backdrop-blur-[2px]">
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
