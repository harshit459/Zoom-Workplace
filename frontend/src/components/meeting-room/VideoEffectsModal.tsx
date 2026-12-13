"use client";

import { Ban, Sparkles, X } from "lucide-react";
import {
  isVideoEffectsSupported,
  type VideoEffectConfig,
} from "@/lib/videoEffects";

interface VideoEffectsModalProps {
  open: boolean;
  currentEffect: VideoEffectConfig;
  livekitEnabled: boolean;
  onSelectEffect: (config: VideoEffectConfig) => Promise<boolean>;
  onClose: () => void;
}

export function VideoEffectsModal({
  open,
  currentEffect,
  livekitEnabled,
  onSelectEffect,
  onClose,
}: VideoEffectsModalProps) {
  if (!open) return null;

  const supported = isVideoEffectsSupported();

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Video Effects"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-[480px] rounded-[16px] border border-[#2D3138] bg-[#1C1F24] p-6 text-white shadow-[0_16px_40px_rgba(0,0,0,0.5)]">
        <div className="mb-4 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-[#2D8CFF]" />
            <h2 className="text-[16px] font-semibold">Background &amp; Effects</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close video effects"
            className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[#A0A6B1] hover:bg-[#2D3138] hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {!supported && (
          <div className="mb-4 rounded-[10px] border border-[#92400E] bg-[#92400E]/20 px-3 py-2 text-[12px] text-[#FCD34D]">
            Your browser does not support Canvas video track processing. Video effects are disabled.
          </div>
        )}

        {!livekitEnabled && (
          <div className="mb-4 rounded-[10px] border border-[#2D3138] bg-[#22252A] px-3 py-2 text-[12px] text-[#A0A6B1]">
            LiveKit media is currently unconfigured; preferences will apply when media is active.
          </div>
        )}

        <div className="grid grid-cols-2 gap-2.5">
          {/* None */}
          <button
            type="button"
            onClick={() => void onSelectEffect({ mode: "none" })}
            className={`flex h-[76px] flex-col items-center justify-center gap-1.5 rounded-[10px] border text-[12px] font-medium transition-colors cursor-pointer ${
              currentEffect.mode === "none"
                ? "border-[#0E72ED] bg-[#0E72ED]/15 text-white"
                : "border-[#2D3138] bg-[#22252A] text-[#D1D5DB] hover:bg-[#2D3138]"
            }`}
          >
            <Ban className="h-5 w-5" />
            <span>None</span>
          </button>

          {/* Blur */}
          <button
            type="button"
            disabled={!supported}
            onClick={() => void onSelectEffect({ mode: "blur" })}
            className={`flex h-[76px] flex-col items-center justify-center gap-1.5 rounded-[10px] border text-[12px] font-medium transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
              currentEffect.mode === "blur"
                ? "border-[#0E72ED] bg-[#0E72ED]/15 text-white"
                : "border-[#2D3138] bg-[#22252A] text-[#D1D5DB] hover:bg-[#2D3138]"
            }`}
          >
            <Sparkles className="h-5 w-5" />
            <span>Blur</span>
          </button>
        </div>

        <p className="mt-4 text-[11px] leading-relaxed text-[#A0A6B1]">
          Uses local browser Canvas track processing with LiveKit. Full ML person segmentation
          requires <code className="text-[#D1D5DB]">@livekit/track-processors</code>.
        </p>
      </div>
    </div>
  );
}
