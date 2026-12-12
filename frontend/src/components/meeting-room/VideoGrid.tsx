"use client";

import { useEffect, useRef } from "react";
import type { Track } from "livekit-client";
import type { ScreenShareInfo } from "@/hooks/useLiveKitRoom";
import type { ParticipantPublic } from "@/types/meeting";
import { ParticipantTile } from "@/components/meeting-room/ParticipantTile";

interface VideoGridProps {
  participants: ParticipantPublic[];
  selfId: string;
  activeSpeakerIds: Set<string>;
  videoTracksByIdentity: Map<string, Track>;
  screenShare: ScreenShareInfo | null;
}

function getGridClasses(count: number): string {
  if (count <= 1) return "grid-cols-1 max-w-[960px] mx-auto";
  if (count === 2) return "grid-cols-1 sm:grid-cols-2";
  if (count <= 4) return "grid-cols-1 sm:grid-cols-2";
  if (count <= 6) return "grid-cols-2 lg:grid-cols-3";
  if (count <= 9) return "grid-cols-2 md:grid-cols-3";
  return "grid-cols-2 md:grid-cols-3 lg:grid-cols-4";
}

export function VideoGrid({
  participants,
  selfId,
  activeSpeakerIds,
  videoTracksByIdentity,
  screenShare,
}: VideoGridProps) {
  const screenVideoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const el = screenVideoRef.current;
    if (!el || !screenShare) return;
    screenShare.track.attach(el);
    return () => {
      screenShare.track.detach(el);
    };
  }, [screenShare]);

  if (screenShare) {
    return (
      <div className="flex h-full w-full flex-col gap-3 p-3 sm:p-4">
        <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden rounded-[10px] border border-[#2D3138] bg-[#0B0D0F]">
          <video
            ref={screenVideoRef}
            autoPlay
            playsInline
            className="h-full w-full object-contain"
          />
          <span className="absolute left-3 top-3 rounded-[6px] bg-[#23B559] px-2.5 py-1 text-[12px] font-semibold text-white">
            {screenShare.participantName} is sharing screen
          </span>
        </div>

        <div className="flex h-[116px] shrink-0 gap-2.5 overflow-x-auto pb-1">
          {participants.map((p) => (
            <div key={p.id} className="h-full w-[180px] shrink-0">
              <ParticipantTile
                participant={p}
                isSelf={p.id === selfId}
                isActiveSpeaker={activeSpeakerIds.has(p.id)}
                videoTrack={videoTracksByIdentity.get(p.id)}
                compact
              />
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full w-full items-center justify-center p-3 sm:p-4">
      <div
        className={`grid h-full w-full auto-rows-fr gap-2.5 sm:gap-3 ${getGridClasses(
          participants.length
        )}`}
      >
        {participants.map((p) => (
          <ParticipantTile
            key={p.id}
            participant={p}
            isSelf={p.id === selfId}
            isActiveSpeaker={activeSpeakerIds.has(p.id)}
            videoTrack={videoTracksByIdentity.get(p.id)}
          />
        ))}
      </div>
    </div>
  );
}
