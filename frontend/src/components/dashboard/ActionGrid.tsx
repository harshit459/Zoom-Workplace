"use client";

import { useEffect, useRef, useState } from "react";
import { CalendarDays, ChevronDown, List, Plus, Video, VideoOff } from "lucide-react";

interface ActionGridProps {
  onNewMeeting: () => void;
  onJoin: () => void;
  onSchedule: () => void;
  onViewMeetings?: () => void;
  creatingInstant: boolean;
}

export function ActionGrid({
  onNewMeeting,
  onJoin,
  onSchedule,
  onViewMeetings,
  creatingInstant,
}: ActionGridProps) {
  const [dayNumber, setDayNumber] = useState<string>("13");
  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const [startWithVideo, setStartWithVideo] = useState(false);
  const newMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setDayNumber(String(new Date().getDate()));
    try {
      const saved = window.localStorage.getItem("velomeet_start_with_video");
      if (saved !== null) setStartWithVideo(saved === "true");
    } catch {
      // Ignore storage failures
    }
  }, []);

  useEffect(() => {
    if (!newMenuOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (newMenuRef.current && !newMenuRef.current.contains(e.target as Node)) {
        setNewMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setNewMenuOpen(false);
    };
    document.addEventListener("mousedown", onOutside);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("keydown", onKey);
    };
  }, [newMenuOpen]);

  const toggleStartWithVideo = () => {
    setStartWithVideo((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem("velomeet_start_with_video", String(next));
      } catch {
        // Ignore storage failures
      }
      return next;
    });
  };

  return (
    <div className="flex items-start justify-center gap-6 min-[400px]:gap-[44px] sm:gap-[60px]">
      {/* New meeting — Exact 56×56px tile, 28px icon, 12px label gap */}
      <div className="relative flex w-[56px] flex-col items-center" ref={newMenuRef}>
        <button
          type="button"
          onClick={onNewMeeting}
          disabled={creatingInstant}
          className="group flex flex-col items-center focus:outline-none cursor-pointer disabled:opacity-60"
        >
          <span className="flex h-[56px] w-[56px] items-center justify-center rounded-[16px] bg-[#FF742E] text-white transition-transform group-hover:scale-[1.03] group-hover:bg-[#F0641E] group-active:scale-[0.98]">
            {startWithVideo ? (
              <Video className="h-[28px] w-[28px]" fill="currentColor" strokeWidth={1.6} />
            ) : (
              <VideoOff className="h-[28px] w-[28px]" strokeWidth={2} />
            )}
          </span>
        </button>

        <div className="mt-[12px] flex items-center gap-0.5 whitespace-nowrap">
          <button
            type="button"
            onClick={onNewMeeting}
            disabled={creatingInstant}
            className="text-[12.5px] leading-[16px] font-normal text-[#4B5563] hover:text-[#131619] cursor-pointer disabled:opacity-60"
          >
            {creatingInstant ? "Creating..." : "New meeting"}
          </button>
          <button
            type="button"
            onClick={() => setNewMenuOpen((prev) => !prev)}
            aria-label="New meeting options"
            aria-expanded={newMenuOpen}
            aria-haspopup="menu"
            className="flex h-[16px] w-[16px] items-center justify-center rounded-[4px] text-[#6E7680] transition-colors hover:bg-[#ECEFF3] hover:text-[#131619] cursor-pointer"
          >
            <ChevronDown className="h-[13px] w-[13px]" />
          </button>
        </div>

        {newMenuOpen && (
          <div
            role="menu"
            aria-label="New meeting options"
            className="absolute left-0 top-[90px] z-40 w-[224px] max-w-[calc(100vw-32px)] rounded-[10px] border border-[#E5E7EB] bg-white p-1.5 text-left text-[12.5px] text-[#131619] shadow-[0_12px_32px_rgba(0,0,0,0.14)] sm:left-1/2 sm:-translate-x-1/2"
          >
            <label className="flex cursor-pointer items-center gap-2.5 rounded-[7px] px-2.5 py-2 hover:bg-[#F2F4F7]">
              <input
                type="checkbox"
                checked={startWithVideo}
                onChange={toggleStartWithVideo}
                className="h-3.5 w-3.5 accent-[#0B5CFF]"
              />
              <span>Start with video</span>
            </label>
            <div className="my-1 border-t border-[#EEF0F3]" />
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setNewMenuOpen(false);
                onNewMeeting();
              }}
              className="flex w-full items-center gap-2.5 rounded-[7px] px-2.5 py-2 text-left hover:bg-[#F2F4F7] cursor-pointer"
            >
              <Video className="h-3.5 w-3.5 text-[#FF742E]" />
              <span>Start instant meeting</span>
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                setNewMenuOpen(false);
                onSchedule();
              }}
              className="flex w-full items-center gap-2.5 rounded-[7px] px-2.5 py-2 text-left hover:bg-[#F2F4F7] cursor-pointer"
            >
              <CalendarDays className="h-3.5 w-3.5 text-[#0B5CFF]" />
              <span>Schedule a meeting</span>
            </button>
            {onViewMeetings && (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setNewMenuOpen(false);
                  onViewMeetings();
                }}
                className="flex w-full items-center gap-2.5 rounded-[7px] px-2.5 py-2 text-left hover:bg-[#F2F4F7] cursor-pointer"
              >
                <List className="h-3.5 w-3.5 text-[#6E7680]" />
                <span>View all meetings</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Join — Exact 56×56px tile, 28px white rounded square + plus, 12px label gap */}
      <button
        type="button"
        onClick={onJoin}
        className="group flex w-[56px] flex-col items-center focus:outline-none cursor-pointer"
      >
        <span className="flex h-[56px] w-[56px] items-center justify-center rounded-[16px] bg-[#0B5CFF] text-white transition-transform group-hover:scale-[1.03] group-hover:bg-[#0950DB] group-active:scale-[0.98]">
          <span className="flex h-[28px] w-[28px] items-center justify-center rounded-[7px] bg-white text-[#0B5CFF]">
            <Plus className="h-[19px] w-[19px]" strokeWidth={2.75} />
          </span>
        </span>
        <span className="mt-[12px] text-[12.5px] leading-[16px] font-normal text-[#4B5563]">
          Join
        </span>
      </button>

      {/* Schedule — Exact 56×56px tile, 28px calendar with today's day number, 12px label gap */}
      <button
        type="button"
        onClick={onSchedule}
        className="group flex w-[56px] flex-col items-center focus:outline-none cursor-pointer"
      >
        <span className="flex h-[56px] w-[56px] items-center justify-center rounded-[16px] bg-[#0B5CFF] text-white transition-transform group-hover:scale-[1.03] group-hover:bg-[#0950DB] group-active:scale-[0.98]">
          <span className="relative flex h-[28px] w-[28px] flex-col items-center justify-end overflow-hidden rounded-[6px] bg-white pb-[3px] text-[#0B5CFF]">
            <span className="absolute inset-x-0 top-0 flex h-[7px] items-center justify-around bg-white/95 px-[4px]">
              <span className="h-[4px] w-[2px] rounded-full bg-[#0B5CFF]" />
              <span className="h-[4px] w-[2px] rounded-full bg-[#0B5CFF]" />
            </span>
            <span className="text-[13px] font-bold leading-none tabular-nums">
              {dayNumber}
            </span>
          </span>
        </span>
        <span className="mt-[12px] text-[12.5px] leading-[16px] font-normal text-[#4B5563]">
          Schedule
        </span>
      </button>
    </div>
  );
}
