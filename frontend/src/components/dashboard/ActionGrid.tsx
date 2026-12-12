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
    <div className="grid grid-cols-2 gap-x-8 gap-y-7 sm:gap-x-10">
      {/* New Meeting — Signature Zoom Orange */}
      <button
        type="button"
        onClick={onNewMeeting}
        disabled={creatingInstant}
        className="group flex flex-col items-center gap-2.5 focus:outline-none cursor-pointer disabled:opacity-60"
      >
        <span className="flex h-[64px] w-[64px] items-center justify-center rounded-[16px] bg-[#FF742E] text-white shadow-sm transition-transform group-hover:scale-[1.03] group-hover:bg-[#F0641E] group-active:scale-[0.98]">
          <Video className="h-7 w-7" />
        </span>
        <span className="text-[13px] font-medium text-[#131619]">
          {creatingInstant ? "Creating..." : "New Meeting"}
        </span>
      </button>

      {/* Join — Zoom Blue */}
      <button
        type="button"
        onClick={onJoin}
        className="group flex flex-col items-center gap-2.5 focus:outline-none cursor-pointer"
      >
        <span className="flex h-[64px] w-[64px] items-center justify-center rounded-[16px] bg-[#0E72ED] text-white shadow-sm transition-transform group-hover:scale-[1.03] group-hover:bg-[#0B5ED7] group-active:scale-[0.98]">
          <PlusSquare className="h-7 w-7" />
        </span>
        <span className="text-[13px] font-medium text-[#131619]">Join</span>
      </button>

      {/* Schedule — Zoom Blue */}
      <button
        type="button"
        onClick={onSchedule}
        className="group flex flex-col items-center gap-2.5 focus:outline-none cursor-pointer"
      >
        <span className="flex h-[64px] w-[64px] items-center justify-center rounded-[16px] bg-[#0E72ED] text-white shadow-sm transition-transform group-hover:scale-[1.03] group-hover:bg-[#0B5ED7] group-active:scale-[0.98]">
          <CalendarPlus className="h-7 w-7" />
        </span>
        <span className="text-[13px] font-medium text-[#131619]">Schedule</span>
      </button>

      {/* Share Screen — Zoom Blue */}
      <button
        type="button"
        onClick={onShareScreen}
        className="group flex flex-col items-center gap-2.5 focus:outline-none cursor-pointer"
      >
        <span className="flex h-[64px] w-[64px] items-center justify-center rounded-[16px] bg-[#0E72ED] text-white shadow-sm transition-transform group-hover:scale-[1.03] group-hover:bg-[#0B5ED7] group-active:scale-[0.98]">
          <MonitorUp className="h-7 w-7" />
        </span>
        <span className="text-[13px] font-medium text-[#131619]">Share Screen</span>
      </button>
    </div>
  );
}
