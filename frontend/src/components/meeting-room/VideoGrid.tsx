"use client";

import { useEffect, useRef, useState } from "react";
import type { Track } from "livekit-client";
import { Users } from "lucide-react";
import type { ScreenShareInfo } from "@/hooks/useLiveKitRoom";
import type { ParticipantPublic } from "@/types/meeting";
import { ParticipantTile } from "@/components/meeting-room/ParticipantTile";

export const MAX_VISIBLE_GALLERY_TILES = 11;

export interface GalleryLayout {
  pageSize: number;
  cols: number;
}

/**
 * Compute balanced Gallery column count implementing the 11 + 1 overflow rule:
 * - Up to 11 participants: all shown normally (no overflow tile).
 * - 12+ participants: 11 actual participant tiles + 1 overflow tile (12 slots total).
 */
export function computeGalleryLayout(
  totalSlotCount: number,
  isMobile: boolean
): GalleryLayout {
  const pageSize = MAX_VISIBLE_GALLERY_TILES;
  if (totalSlotCount <= 1) return { pageSize, cols: 1 };
  if (totalSlotCount === 2) return { pageSize, cols: isMobile ? 1 : 2 };
  if (totalSlotCount <= 4) return { pageSize, cols: 2 };
  if (totalSlotCount <= 6) return { pageSize, cols: isMobile ? 2 : 3 };
  return { pageSize, cols: isMobile ? 2 : 4 };
}

/**
 * Select the visible gallery slice (max 11) and overflow count while:
 * - Preserving relative order (raised hands already prioritized)
 * - Always keeping selfId visible on the first gallery page when present
 * - Deduplicating by participant ID
 */
export function selectGallerySlice(
  orderedParticipants: ParticipantPublic[],
  selfId: string
): { visible: ParticipantPublic[]; overflowCount: number } {
  const seen = new Set<string>();
  const unique: ParticipantPublic[] = [];
  for (const p of orderedParticipants) {
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    unique.push(p);
  }

  if (unique.length <= MAX_VISIBLE_GALLERY_TILES) {
    return { visible: unique, overflowCount: 0 };
  }

  const visible = unique.slice(0, MAX_VISIBLE_GALLERY_TILES);
  const selfIdx = unique.findIndex((p) => p.id === selfId);
  if (selfIdx >= MAX_VISIBLE_GALLERY_TILES) {
    visible[MAX_VISIBLE_GALLERY_TILES - 1] = unique[selfIdx];
  }
  return {
    visible,
    overflowCount: unique.length - MAX_VISIBLE_GALLERY_TILES,
  };
}

interface VideoGridProps {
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

export function VideoGrid({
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
}: VideoGridProps) {
  const screenVideoRef = useRef<HTMLVideoElement | null>(null);
  const [isMobile, setIsMobile] = useState(false);

  useEffect(() => {
    const check = () => setIsMobile(window.innerWidth < 640);
    check();
    window.addEventListener("resize", check);
    return () => window.removeEventListener("resize", check);
  }, []);

  useEffect(() => {
    const el = screenVideoRef.current;
    if (!el || !screenShare) return;
    screenShare.track.attach(el);
    return () => {
      screenShare.track.detach(el);
      el.srcObject = null;
    };
  }, [screenShare]);

  const afterSelfFilter =
    showSelfView || participants.length <= 1
      ? participants
      : participants.filter((p) => p.id !== selfId);
  const videoOnly = hideNonVideo ? afterSelfFilter.filter((p) => p.is_video_on) : afterSelfFilter;
  const unsortedDisplayed = videoOnly.length > 0 ? videoOnly : afterSelfFilter;
  // Move participants with raised hands to the front, preserving relative order
  const displayedParticipants =
    raisedHandIds && raisedHandIds.size > 0
      ? [
          ...unsortedDisplayed.filter((p) => raisedHandIds.has(p.id)),
          ...unsortedDisplayed.filter((p) => !raisedHandIds.has(p.id)),
        ]
      : unsortedDisplayed;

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

        <div className="flex w-full shrink-0 justify-center">
          <div
            onWheel={(e) => {
              if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
                e.currentTarget.scrollLeft += e.deltaY;
              }
            }}
            className="no-scrollbar flex h-[116px] w-fit max-w-full gap-2.5 overflow-x-auto overflow-y-hidden scroll-smooth"
          >
            {participants.map((p) => (
              <div key={p.id} className="h-full w-[180px] shrink-0">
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
      </div>
    );
  }

  const pinnedParticipant = pinnedParticipantId
    ? displayedParticipants.find((p) => p.id === pinnedParticipantId) ?? null
    : null;

  if (pinnedParticipant) {
    const others = displayedParticipants.filter((p) => p.id !== pinnedParticipant.id);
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
                    isPinned={false}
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
              participant={pinnedParticipant}
              isSelf={pinnedParticipant.id === selfId}
              isActiveSpeaker={activeSpeakerIds.has(pinnedParticipant.id)}
              videoTrack={videoTracksByIdentity.get(pinnedParticipant.id)}
              mirrorSelf={mirrorSelf}
              isPinned
              isHandRaised={Boolean(raisedHandIds?.has(pinnedParticipant.id))}
              fit="cover"
              onTogglePin={onTogglePin ? () => onTogglePin(pinnedParticipant.id) : undefined}
            />
          </div>
        </div>
      </div>
    );
  }

  const { visible: visibleParticipants, overflowCount } = selectGallerySlice(
    displayedParticipants,
    selfId
  );
  const totalSlotCount = visibleParticipants.length + (overflowCount > 0 ? 1 : 0);
  const { cols } = computeGalleryLayout(totalSlotCount, isMobile);

  // Use responsive centered flex-wrap rows so partial rows stay balanced with zero empty gaps
  const tileWidthClass =
    cols === 1
      ? "w-full max-w-[960px]"
      : cols === 2
        ? "w-[calc(50%-6px)] max-w-[600px]"
        : cols === 3
          ? "w-[calc(33.333%-8px)] max-w-[440px]"
          : "w-[calc(25%-9px)] max-w-[340px]";

  const rows = Math.max(1, Math.ceil(totalSlotCount / cols));
  const tileHeightClass =
    isMobile && rows > 2
      ? "min-h-[112px]"
      : rows === 1
        ? cols === 1
          ? "max-h-full"
          : "h-full max-h-[620px]"
        : rows === 2
          ? "h-[calc(50%-6px)] max-h-[340px]"
          : "h-[calc(33.333%-8px)] max-h-[240px]";

  return (
    <div className="relative flex h-full w-full flex-col items-center justify-center overflow-y-auto p-3 sm:overflow-hidden sm:p-4">
      <div className="flex h-full w-full flex-wrap content-center items-center justify-center gap-2.5 sm:gap-3">
        {visibleParticipants.map((p) => (
          <div
            key={p.id}
            className={`${tileWidthClass} ${tileHeightClass} min-h-[104px] aspect-video`}
          >
            <ParticipantTile
              participant={p}
              isSelf={p.id === selfId}
              isActiveSpeaker={activeSpeakerIds.has(p.id)}
              videoTrack={videoTracksByIdentity.get(p.id)}
              compact={totalSlotCount >= 5}
              mirrorSelf={mirrorSelf}
              isPinned={pinnedParticipantId === p.id}
              isHandRaised={Boolean(raisedHandIds?.has(p.id))}
              onTogglePin={onTogglePin ? () => onTogglePin(p.id) : undefined}
            />
          </div>
        ))}

        {overflowCount > 0 && (
          <button
            type="button"
            onClick={() => onOpenParticipants?.()}
            aria-label={`View ${overflowCount} more ${overflowCount === 1 ? "participant" : "participants"} in participants panel`}
            className={`${tileWidthClass} ${tileHeightClass} min-h-[104px] aspect-video flex flex-col items-center justify-center gap-1.5 rounded-[8px] border border-[#3A3F47] bg-[#22252A] text-white transition-colors hover:border-[#60A5FA]/60 hover:bg-[#2D3138] focus:outline-none focus:ring-2 focus:ring-[#0E72ED] cursor-pointer`}
          >
            <Users className="h-5 w-5 text-[#A0A6B1]" aria-hidden="true" />
            <span className="tabular-nums text-[24px] font-semibold leading-none text-white sm:text-[28px]">
              +{overflowCount}
            </span>
            <span className="text-[12px] font-medium text-[#A0A6B1]">
              {overflowCount === 1 ? "more participant" : "more participants"}
            </span>
          </button>
        )}
      </div>
    </div>
  );
}
