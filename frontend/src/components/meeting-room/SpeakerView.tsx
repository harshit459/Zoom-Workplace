"use client";

import type { Track } from "livekit-client";
import type { ScreenShareInfo } from "@/hooks/useLiveKitRoom";
import type { ParticipantPublic } from "@/types/meeting";
import { ParticipantTile } from "@/components/meeting-room/ParticipantTile";
import { VideoGrid } from "@/components/meeting-room/VideoGrid";

interface SpeakerViewProps {
  participants: ParticipantPublic[];
  selfId: string;
  activeSpeakerIds: Set<string>;
  videoTracksByIdentity: Map<string, Track>;
  screenShare: ScreenShareInfo | null;
}

export function SpeakerView({
  participants,
  selfId,
  activeSpeakerIds,
  videoTracksByIdentity,
  screenShare,
}: SpeakerViewProps) {
  if (screenShare || participants.length <= 1) {
    return (
      <VideoGrid
        participants={participants}
        selfId={selfId}
        activeSpeakerIds={activeSpeakerIds}
        videoTracksByIdentity={videoTracksByIdentity}
        screenShare={screenShare}
      />
    );
  }

  // Pick active speaker (preferring non-self if another participant is speaking)
  const activeOther = participants.find(
    (p) => p.id !== selfId && activeSpeakerIds.has(p.id)
  );
  const activeAny = participants.find((p) => activeSpeakerIds.has(p.id));
  const fallbackOther = participants.find((p) => p.id !== selfId);
  const primary = activeOther ?? activeAny ?? fallbackOther ?? participants[0];
  const others = participants.filter((p) => p.id !== primary.id);

  return (
    <div className="flex h-full w-full flex-col gap-3 p-3 sm:p-4">
      {others.length > 0 && (
        <div className="flex h-[116px] shrink-0 justify-center gap-2.5 overflow-x-auto pb-1">
          {others.map((p) => (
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
      )}

      <div className="min-h-0 flex-1">
        <ParticipantTile
          participant={primary}
          isSelf={primary.id === selfId}
          isActiveSpeaker={activeSpeakerIds.has(primary.id)}
          videoTrack={videoTracksByIdentity.get(primary.id)}
        />
      </div>
    </div>
  );
}
