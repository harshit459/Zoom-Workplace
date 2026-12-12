"use client";

import type { Track } from "livekit-client";
import type { ScreenShareInfo } from "@/hooks/useLiveKitRoom";
import type { ParticipantPublic } from "@/types/meeting";
import { ParticipantTile } from "@/components/meeting-room/ParticipantTile";
import { VideoGrid } from "@/components/meeting-room/VideoGrid";

interface SpeakerViewProps {
  participants: ParticipantPublic[];
  selfId: string;
  showSelfView?: boolean;
  mirrorSelf?: boolean;
  hideNonVideo?: boolean;
  pinnedParticipantId?: string | null;
  raisedHandIds?: Set<string>;
  onTogglePin?: (participantId: string) => void;
  onOpenParticipants?: () => void;
  activeSpeakerIds: Set<string>;
  videoTracksByIdentity: Map<string, Track>;
  screenShare: ScreenShareInfo | null;
}

export function SpeakerView({
  participants,
  selfId,
  showSelfView = true,
  mirrorSelf = true,
  hideNonVideo = false,
  pinnedParticipantId = null,
  raisedHandIds,
  onTogglePin,
  onOpenParticipants,
  activeSpeakerIds,
  videoTracksByIdentity,
  screenShare,
}: SpeakerViewProps) {
  const afterSelfFilter =
    showSelfView || participants.length <= 1
      ? participants
      : participants.filter((p) => p.id !== selfId);
  const videoOnly = hideNonVideo ? afterSelfFilter.filter((p) => p.is_video_on) : afterSelfFilter;
  const unsortedDisplayed = videoOnly.length > 0 ? videoOnly : afterSelfFilter;
  const displayed =
    raisedHandIds && raisedHandIds.size > 0
      ? [
          ...unsortedDisplayed.filter((p) => raisedHandIds.has(p.id)),
          ...unsortedDisplayed.filter((p) => !raisedHandIds.has(p.id)),
        ]
      : unsortedDisplayed;

  if (screenShare || displayed.length <= 1) {
    return (
      <VideoGrid
        participants={displayed}
        selfId={selfId}
        showSelfView={showSelfView}
        mirrorSelf={mirrorSelf}
        hideNonVideo={hideNonVideo}
        raisedHandIds={raisedHandIds}
        pinnedParticipantId={pinnedParticipantId}
        onTogglePin={onTogglePin}
        onOpenParticipants={onOpenParticipants}
        activeSpeakerIds={activeSpeakerIds}
        videoTracksByIdentity={videoTracksByIdentity}
        screenShare={screenShare}
      />
    );
  }

  // Pinned participant takes priority over active speaker
  const pinnedTarget = pinnedParticipantId
    ? displayed.find((p) => p.id === pinnedParticipantId)
    : undefined;
  const activeOther = displayed.find(
    (p) => p.id !== selfId && activeSpeakerIds.has(p.id)
  );
  const activeAny = displayed.find((p) => activeSpeakerIds.has(p.id));
  const fallbackOther = displayed.find((p) => p.id !== selfId);
  const primary = pinnedTarget ?? activeOther ?? activeAny ?? fallbackOther ?? displayed[0];
  const others = displayed.filter((p) => p.id !== primary.id);

  return (
    <div className="flex h-full w-full flex-col gap-3 p-3 sm:p-4">
      {others.length > 0 && (
        <div className="flex w-full shrink-0 justify-center">
          <div
            onWheel={(e) => {
              if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                e.currentTarget.scrollLeft += e.deltaY;
              }
            }}
            className="no-scrollbar flex h-[112px] w-fit max-w-full gap-2.5 overflow-x-auto overflow-y-hidden scroll-smooth"
          >
            {others.map((p) => (
              <div key={p.id} className="h-full w-[196px] shrink-0">
                <ParticipantTile
                  participant={p}
                  isSelf={p.id === selfId}
                  isActiveSpeaker={activeSpeakerIds.has(p.id)}
                  videoTrack={videoTracksByIdentity.get(p.id)}
                  compact
                  mirrorSelf={mirrorSelf}
                  isPinned={pinnedParticipantId === p.id}
                  isHandRaised={Boolean(raisedHandIds?.has(p.id))}
                  onTogglePin={onTogglePin ? () => onTogglePin(p.id) : undefined}
                />
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="flex min-h-0 flex-1 items-center justify-center">
        <div className="aspect-video h-full max-h-full w-auto max-w-full">
          <ParticipantTile
            participant={primary}
            isSelf={primary.id === selfId}
            isActiveSpeaker={activeSpeakerIds.has(primary.id)}
            videoTrack={videoTracksByIdentity.get(primary.id)}
            mirrorSelf={mirrorSelf}
            isPinned={pinnedParticipantId === primary.id}
            isHandRaised={Boolean(raisedHandIds?.has(primary.id))}
            fit="cover"
            onTogglePin={onTogglePin ? () => onTogglePin(primary.id) : undefined}
          />
        </div>
      </div>
    </div>
  );
}
