"use client";

import { Video } from "lucide-react";

interface InstantJoinFlowProps {
  stage: "joining" | "mic_prompt";
  busy?: boolean;
  error?: string | null;
  onUseMicrophone: () => void;
  onContinueWithoutMicrophone: () => void;
  onCancel?: () => void;
}

export function InstantJoinFlow({
  stage,
  busy = false,
  error = null,
  onUseMicrophone,
  onContinueWithoutMicrophone,
  onCancel,
}: InstantJoinFlowProps) {
  return (
    <div className="flex min-h-[calc(100vh-56px-56px)] w-full flex-col items-center justify-center bg-[#1D1F21] px-6 py-12 text-center text-white md:min-h-[calc(100vh-74px)] md:rounded-[12px]">
      {stage === "joining" ? (
        <div className="flex flex-col items-center gap-4">
          <div
            aria-label="Joining meeting"
            className="h-[46px] w-[46px] animate-spin rounded-full border-[3px] border-white/85 border-t-[#2D8CFF]"
          />
          <p className="text-[19px] font-medium tracking-[-0.01em] text-white">
            Joining Meeting...
          </p>
        </div>
      ) : (
        <div className="flex max-w-[540px] flex-col items-center">
          {/* Illustration matching Zoom Web microphone permission card */}
          <div className="mb-8 flex h-[176px] w-[200px] items-center justify-center rounded-[14px] bg-[#E8EEF5] p-3 shadow-sm">
            <svg
              viewBox="0 0 220 175"
              className="h-full w-full"
              role="img"
              aria-label="Video meeting microphone illustration"
            >
              {/* Background soft blob */}
              <ellipse cx="105" cy="128" rx="76" ry="30" fill="#F4F7FB" />
              {/* Video badge */}
              <rect x="34" y="34" width="44" height="36" rx="8" fill="#5A8AF2" transform="rotate(-6 56 52)" />
              <path
                d="M46 46h13a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H46a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2zm15 4 7-4v12l-7-4z"
                fill="none"
                stroke="#FFFFFF"
                strokeWidth="2.2"
                strokeLinejoin="round"
                transform="rotate(-6 56 52)"
              />
              {/* Mic badge */}
              <rect x="86" y="18" width="38" height="38" rx="8" fill="#3B63D6" transform="rotate(6 105 37)" />
              <rect x="100" y="26" width="10" height="14" rx="5" fill="none" stroke="#FFFFFF" strokeWidth="2.2" />
              <path d="M96 36a9 9 0 0 0 18 0M105 45v5" fill="none" stroke="#FFFFFF" strokeWidth="2.2" strokeLinecap="round" />
              {/* Mini 3x3 meeting screen */}
              <rect x="128" y="32" width="84" height="58" rx="4" fill="#1F2937" stroke="#374151" strokeWidth="2" />
              <rect x="132" y="36" width="24" height="15" rx="1.5" fill="#FBBF24" />
              <rect x="158" y="36" width="24" height="15" rx="1.5" fill="#C7D2FE" />
              <rect x="184" y="36" width="24" height="15" rx="1.5" fill="#FDE68A" />
              <rect x="132" y="53" width="24" height="15" rx="1.5" fill="#FBCFE8" />
              <rect x="158" y="53" width="24" height="15" rx="1.5" fill="#BFDBFE" />
              <rect x="184" y="53" width="24" height="15" rx="1.5" fill="#DDD6FE" />
              <rect x="132" y="70" width="24" height="15" rx="1.5" fill="#FED7AA" />
              <rect x="158" y="70" width="24" height="15" rx="1.5" fill="#FECACA" />
              <rect x="184" y="70" width="24" height="15" rx="1.5" fill="#E5E7EB" />
              {/* Desk */}
              <rect x="44" y="106" width="132" height="5" rx="2.5" fill="#475569" />
              <line x1="62" y1="111" x2="54" y2="162" stroke="#64748B" strokeWidth="2.5" />
              <line x1="158" y1="111" x2="166" y2="162" stroke="#64748B" strokeWidth="2.5" />
              {/* Person & laptop */}
              <circle cx="101" cy="70" r="10" fill="#B87A4B" />
              <path d="M88 94c0-9 6-14 13-14s13 5 13 14v12H88z" fill="#E59A38" />
              <rect x="108" y="92" width="28" height="14" rx="2" fill="#CBD5E1" transform="skewX(-12)" />
              {/* Chair */}
              <rect x="78" y="96" width="26" height="16" rx="4" fill="#64748B" />
              <line x1="91" y1="112" x2="91" y2="158" stroke="#64748B" strokeWidth="2.5" />
              <line x1="91" y1="138" x2="78" y2="162" stroke="#64748B" strokeWidth="2" />
              <line x1="91" y1="138" x2="104" y2="162" stroke="#64748B" strokeWidth="2" />
            </svg>
          </div>

          <h1 className="text-[20px] sm:text-[22px] font-semibold leading-[1.4] tracking-[-0.01em] text-white">
            Do you want people to see you in the meeting?
          </h1>
          <p className="mt-2.5 text-[14px] text-[#B4B9C2]">
            You can still turn off your microphone and camera anytime in the meeting
          </p>

          {error && (
            <div className="mt-4 w-full max-w-[380px] rounded-[8px] border border-[#7F1D1D] bg-[#450A0A]/80 px-3.5 py-2 text-[13px] text-[#FCA5A5]">
              {error}
            </div>
          )}

          <button
            type="button"
            onClick={onUseMicrophone}
            disabled={busy}
            className="mt-7 inline-flex h-[42px] min-w-[240px] items-center justify-center gap-2 rounded-[8px] bg-[#0E72ED] px-6 text-[14px] font-semibold text-white transition-colors hover:bg-[#1A7DF5] disabled:opacity-60 cursor-pointer"
          >
            <Video className="h-4 w-4" />
            <span>{busy ? "Entering..." : "Use microphone and camera"}</span>
          </button>

          <button
            type="button"
            onClick={onContinueWithoutMicrophone}
            disabled={busy}
            className="mt-4 text-[14px] font-medium text-[#5CA6FF] transition-colors hover:text-[#7FB9FF] disabled:opacity-60 cursor-pointer"
          >
            Continue without microphone and camera
          </button>

          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              disabled={busy}
              className="mt-6 text-[12.5px] text-[#8E95A2] hover:text-white cursor-pointer"
            >
              Cancel
            </button>
          )}
        </div>
      )}
    </div>
  );
}
