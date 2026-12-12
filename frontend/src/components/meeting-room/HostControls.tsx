"use client";

import { useEffect, useRef, useState } from "react";
import { MicOff, PhoneOff, Shield } from "lucide-react";

interface HostControlsProps {
  onMuteAll: () => Promise<void>;
  onEndMeetingForAll: () => Promise<void>;
  busy: boolean;
}

export function HostControls({
  onMuteAll,
  onEndMeetingForAll,
  busy,
}: HostControlsProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onOutside);
    return () => document.removeEventListener("mousedown", onOutside);
  }, [open]);

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="flex flex-col items-center justify-center gap-1 rounded-[8px] px-2.5 py-1.5 text-[#E5E7EB] transition-colors hover:bg-[#2D3138] cursor-pointer sm:px-3"
      >
        <Shield className="h-[19px] w-[19px]" />
        <span className="whitespace-nowrap text-[10px] font-medium sm:text-[11px]">
          <span className="sm:hidden">Host</span>
          <span className="hidden sm:inline">Host tools</span>
        </span>
      </button>

      {open && (
        <div className="absolute bottom-[62px] left-1/2 z-40 w-[210px] -translate-x-1/2 rounded-[10px] border border-[#2D3138] bg-[#1C1F24] p-1.5 shadow-[0_12px_32px_rgba(0,0,0,0.45)]">
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setOpen(false);
              await onMuteAll();
            }}
            className="flex w-full items-center gap-2.5 rounded-[7px] px-3 py-2 text-left text-[13px] text-white transition-colors hover:bg-[#2D3138] cursor-pointer disabled:opacity-50"
          >
            <MicOff className="h-4 w-4 text-[#A0A6B1]" />
            Mute All Participants
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={async () => {
              setOpen(false);
              await onEndMeetingForAll();
            }}
            className="flex w-full items-center gap-2.5 rounded-[7px] px-3 py-2 text-left text-[13px] text-[#F87171] transition-colors hover:bg-[#E02828]/20 cursor-pointer disabled:opacity-50"
          >
            <PhoneOff className="h-4 w-4" />
            End Meeting for All
          </button>
        </div>
      )}
    </div>
  );
}
