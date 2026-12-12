"use client";

import { useEffect, useRef } from "react";

interface LeaveMeetingDialogProps {
  open: boolean;
  isHost: boolean;
  busy: boolean;
  onClose: () => void;
  onLeaveMeeting: () => void;
  onEndMeetingForAll: () => Promise<void>;
}

export function LeaveMeetingDialog({
  open,
  isHost,
  busy,
  onClose,
  onLeaveMeeting,
  onEndMeetingForAll,
}: LeaveMeetingDialogProps) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        onClose();
      }
    };
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label="Leave or End Meeting"
      className="absolute bottom-[64px] right-0 z-40 w-[230px] rounded-[12px] border border-[#2D3138] bg-[#1C1F24] p-2.5 shadow-[0_12px_32px_rgba(0,0,0,0.5)]"
    >
      <div className="space-y-2">
        {isHost && (
          <button
            type="button"
            disabled={busy}
            onClick={onEndMeetingForAll}
            className="h-[36px] w-full rounded-[8px] bg-[#E02828] px-3 text-[13px] font-semibold text-white transition-colors hover:bg-[#C81E1E] cursor-pointer disabled:opacity-60"
          >
            {busy ? "Ending..." : "End Meeting for All"}
          </button>
        )}
        <button
          type="button"
          disabled={busy}
          onClick={onLeaveMeeting}
          className="h-[36px] w-full rounded-[8px] bg-[#2D3138] px-3 text-[13px] font-medium text-white transition-colors hover:bg-[#3A3F47] cursor-pointer disabled:opacity-60"
        >
          Leave Meeting
        </button>
        <button
          type="button"
          onClick={onClose}
          className="h-[32px] w-full rounded-[8px] text-[12px] font-medium text-[#A0A6B1] transition-colors hover:bg-[#22252A] hover:text-white cursor-pointer"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
