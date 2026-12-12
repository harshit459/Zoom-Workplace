"use client";

import { CalendarPlus, MonitorUp, PlusSquare, Video } from "lucide-react";

interface ActionGridProps {
  onNewMeeting: () => void;
  onJoin: () => void;
  onSchedule: () => void;
  onShareScreen: () => void;
  creatingInstant: boolean;
}

export function ActionGrid({
  onNewMeeting,
  onJoin,
  onSchedule,
  onShareScreen,
  creatingInstant,
}: ActionGridProps) {
  return (
    <div className="flex flex-wrap items-start justify-center gap-7 sm:gap-10">
      {/* New meeting — Signature Zoom Orange */}
      <button
        type="button"
        onClick={onNewMeeting}
        disabled={creatingInstant}
        className="group flex flex-col items-center gap-2 focus:outline-none cursor-pointer disabled:opacity-60"
      >
        <span className="flex h-[56px] w-[56px] items-center justify-center rounded-[14px] bg-[#FF742E] text-white shadow-xs transition-transform group-hover:scale-[1.04] group-hover:bg-[#F0641E] group-active:scale-[0.98]">
          <Video className="h-[26px] w-[26px]" />
        </span>
        <span className="text-[12px] font-normal text-[#374151]">
          {creatingInstant ? "Creating..." : "New meeting"}
        </span>
      </button>

      {/* Join — Zoom Blue */}
      <button
        type="button"
        onClick={onJoin}
        className="group flex flex-col items-center gap-2 focus:outline-none cursor-pointer"
      >
        <span className="flex h-[56px] w-[56px] items-center justify-center rounded-[14px] bg-[#0E72ED] text-white shadow-xs transition-transform group-hover:scale-[1.04] group-hover:bg-[#0B5ED7] group-active:scale-[0.98]">
          <PlusSquare className="h-[26px] w-[26px]" />
        </span>
        <span className="text-[12px] font-normal text-[#374151]">Join</span>
      </button>

      {/* Schedule — Zoom Blue */}
      <button
        type="button"
        onClick={onSchedule}
        className="group flex flex-col items-center gap-2 focus:outline-none cursor-pointer"
      >
        <span className="flex h-[56px] w-[56px] items-center justify-center rounded-[14px] bg-[#0E72ED] text-white shadow-xs transition-transform group-hover:scale-[1.04] group-hover:bg-[#0B5ED7] group-active:scale-[0.98]">
          <CalendarPlus className="h-[26px] w-[26px]" />
        </span>
        <span className="text-[12px] font-normal text-[#374151]">Schedule</span>
      </button>

      {/* Share screen — Zoom Blue */}
      <button
        type="button"
        onClick={onShareScreen}
        className="group flex flex-col items-center gap-2 focus:outline-none cursor-pointer"
      >
        <span className="flex h-[56px] w-[56px] items-center justify-center rounded-[14px] bg-[#0E72ED] text-white shadow-xs transition-transform group-hover:scale-[1.04] group-hover:bg-[#0B5ED7] group-active:scale-[0.98]">
          <MonitorUp className="h-[26px] w-[26px]" />
        </span>
        <span className="text-[12px] font-normal text-[#374151]">Share screen</span>
      </button>
    </div>
  );
}
