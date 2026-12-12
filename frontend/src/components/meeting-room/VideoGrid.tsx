"use client";

import { useEffect, useRef, useState } from "react";
import type { Track } from "livekit-client";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { ScreenShareInfo } from "@/hooks/useLiveKitRoom";
import type { ParticipantPublic } from "@/types/meeting";
import { ParticipantTile } from "@/components/meeting-room/ParticipantTile";

export interface GalleryLayout {
  pageSize: number;
  cols: number;
}

/**
 * Compute balanced Gallery pagination and column count for 1..16+ participants
 * across desktop/laptop (max 9/page) and mobile (max 4/page) viewports.
 */
export function computeGalleryLayout(
  visibleCount: number,
  isMobile: boolean
): GalleryLayout {
  const pageSize = isMobile ? 4 : 9;
  if (visibleCount <= 1) return { pageSize, cols: 1 };
  if (visibleCount === 2) return { pageSize, cols: isMobile ? 1 : 2 };
  if (visibleCount <= 4) return { pageSize, cols: 2 };
  return { pageSize, cols: isMobile ? 2 : 3 };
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
  activeSpeakerIds,
  videoTracksByIdentity,
  screenShare,
}: VideoGridProps) {
  const screenVideoRef = useRef<HTMLVideoElement | null>(null);
  const [page, setPage] = useState(0);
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

  const pageSize = isMobile ? 4 : 9;
  const totalPages = Math.max(1, Math.ceil(displayedParticipants.length / pageSize));
  const safePage = Math.min(page, totalPages - 1);

  useEffect(() => {
    if (page !== safePage) {
      setPage(safePage);
    }
  }, [page, safePage]);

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
                mirrorSelf={mirrorSelf}
                isPinned={pinnedParticipantId === p.id}
                isHandRaised={Boolean(raisedHandIds?.has(p.id))}
                onTogglePin={onTogglePin ? () => onTogglePin(p.id) : undefined}
              />
            </div>
          ))}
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
          <div className="flex h-[112px] shrink-0 justify-center gap-2.5 overflow-x-auto pb-1">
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

  const startIdx = safePage * pageSize;
  const visibleParticipants = displayedParticipants.slice(startIdx, startIdx + pageSize);
  const { cols } = computeGalleryLayout(visibleParticipants.length, isMobile);

  // Use flex-wrap centered rows so partial rows (e.g. 3, 5, 8) stay centered without awkward empty gaps
  const tileWidthClass =
    cols === 1
      ? "w-full max-w-[960px]"
      : cols === 2
        ? "w-[calc(50%-6px)] max-w-[600px]"
        : "w-[calc(33.333%-8px)] max-w-[440px]";

  const rows = Math.max(1, Math.ceil(visibleParticipants.length / cols));
  const tileHeightClass =
    rows === 1
      ? cols === 1
        ? "max-h-full"
        : "h-full max-h-[620px]"
      : rows === 2
        ? "h-[calc(50%-6px)] max-h-[340px]"
        : "h-[calc(33.333%-8px)] max-h-[240px]";

  return (
    <div className="relative flex h-full w-full flex-col items-center justify-center p-3 sm:p-4">
      <div className="flex h-full w-full flex-wrap content-center items-center justify-center gap-2.5 sm:gap-3">
        {visibleParticipants.map((p) => (
          <div
            key={p.id}
            className={`${tileWidthClass} ${tileHeightClass} min-h-[120px] aspect-video`}
          >
            <ParticipantTile
              participant={p}
              isSelf={p.id === selfId}
              isActiveSpeaker={activeSpeakerIds.has(p.id)}
              videoTrack={videoTracksByIdentity.get(p.id)}
              compact={visibleParticipants.length >= 5}
              mirrorSelf={mirrorSelf}
              isPinned={pinnedParticipantId === p.id}
              isHandRaised={Boolean(raisedHandIds?.has(p.id))}
              onTogglePin={onTogglePin ? () => onTogglePin(p.id) : undefined}
            />
          </div>
        ))}
      </div>

      {totalPages > 1 && (
        <div className="mt-2 flex shrink-0 items-center gap-2 rounded-[8px] border border-[#2D3138] bg-[#1C1F24] px-2.5 py-1 text-[12px] text-white">
          <button
            type="button"
            aria-label="Previous gallery page"
            disabled={safePage === 0}
            onClick={() => setPage((p) => Math.max(0, p - 1))}
            className="flex h-6 w-6 items-center justify-center rounded hover:bg-[#2D3138] disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <span className="tabular-nums font-medium text-[#D1D5DB]">
            {safePage + 1} / {totalPages}
          </span>
          <button
            type="button"
            aria-label="Next gallery page"
            disabled={safePage >= totalPages - 1}
            onClick={() => setPage((p) => Math.min(totalPages - 1, p + 1))}
            className="flex h-6 w-6 items-center justify-center rounded hover:bg-[#2D3138] disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      )}
    </div>
  );
}
