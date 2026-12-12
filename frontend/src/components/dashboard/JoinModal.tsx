"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ChevronDown, X } from "lucide-react";
import { ApiClientError, lookupMeeting } from "@/lib/api";
import { extractIdentifier } from "@/lib/formatters";
import { getStoredDisplayName, setStoredDisplayName } from "@/lib/storage";

interface JoinModalProps {
  open: boolean;
  onClose: () => void;
}

export function JoinModal({ open, onClose }: JoinModalProps) {
  const router = useRouter();
  const [identifierInput, setIdentifierInput] = useState("");
  const [displayName, setDisplayName] = useState("Guest");
  const [dontConnectAudio, setDontConnectAudio] = useState(false);
  const [turnOffVideo, setTurnOffVideo] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setDisplayName(getStoredDisplayName());
      setError(null);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const cleaned = extractIdentifier(identifierInput);
  const canSubmit = cleaned.length > 0 && displayName.trim().length > 0 && !submitting;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cleaned) return;
    const trimmedName = displayName.trim();
    if (!trimmedName) {
      setError("Please enter your display name.");
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await lookupMeeting(cleaned);
      setStoredDisplayName(trimmedName, "tab");
      const query = new URLSearchParams();
      if (dontConnectAudio) query.set("mute", "1");
      if (turnOffVideo) query.set("video", "0");
      const qs = query.toString();
      onClose();
      router.push(`/join/${encodeURIComponent(cleaned)}${qs ? `?${qs}` : ""}`);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
      } else {
        setError("Unable to validate meeting. Please try again.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Join meeting"
        className="w-full max-w-[448px] overflow-hidden rounded-[12px] border border-[#E5E7EB] bg-white shadow-[0_16px_48px_rgba(0,0,0,0.18)]"
      >
        {/* Zoom Workplace window header */}
        <div className="flex h-[44px] items-center justify-between px-4">
          <div className="flex items-center gap-2">
            <span className="flex h-5 w-5 items-center justify-center rounded-[5px] bg-[#0E72ED] text-[10px] font-bold text-white">
              Z
            </span>
            <span className="text-[13px] font-normal text-[#68687B]">Zoom Workplace</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close join dialog"
            className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[#68687B] transition-colors hover:bg-[#F2F4F7] hover:text-[#131619] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="px-7 pb-6 pt-3">
          <h2 className="text-[22px] font-bold tracking-tight text-[#131619]">
            Join meeting
          </h2>

          <div className="mt-5 space-y-3.5">
            <div className="relative">
              <input
                value={identifierInput}
                onChange={(e) => {
                  setIdentifierInput(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="Meeting ID or personal link name"
                autoFocus
                aria-label="Meeting ID or personal link name"
                className="h-[46px] w-full rounded-[10px] border-2 border-[#0E72ED] bg-white pl-3.5 pr-9 text-[15px] text-[#131619] placeholder:text-[#68687B] focus:outline-none"
              />
              <ChevronDown
                aria-hidden="true"
                className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#374151]"
              />
            </div>

            <input
              value={displayName}
              onChange={(e) => {
                setDisplayName(e.target.value);
                if (error) setError(null);
              }}
              maxLength={60}
              placeholder="Your name"
              aria-label="Your display name"
              className="h-[46px] w-full rounded-[10px] border border-[#8A9099] bg-white px-3.5 text-[15px] text-[#131619] placeholder:text-[#68687B] focus:border-[#0E72ED] focus:outline-none"
            />
          </div>

          <div className="mt-4 space-y-2.5 text-[14px] text-[#131619]">
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={dontConnectAudio}
                onChange={(e) => setDontConnectAudio(e.target.checked)}
                className="h-4 w-4 rounded border-[#8A9099] accent-[#0E72ED]"
              />
              <span>Don&apos;t connect to audio</span>
            </label>
            <label className="flex items-center gap-2.5 cursor-pointer">
              <input
                type="checkbox"
                checked={turnOffVideo}
                onChange={(e) => setTurnOffVideo(e.target.checked)}
                className="h-4 w-4 rounded border-[#8A9099] accent-[#0E72ED]"
              />
              <span>Turn off my video</span>
            </label>
          </div>

          {error && (
            <div className="mt-3 rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-[13px] text-[#991B1B]">
              {error}
            </div>
          )}

          <div className="mt-5 flex justify-end gap-3">
            <button
              type="submit"
              disabled={!canSubmit}
              className="h-[38px] min-w-[92px] rounded-[8px] bg-[#0E72ED] px-5 text-[14px] font-semibold text-white transition-colors hover:bg-[#0B5ED7] disabled:bg-[#EAECEF] disabled:text-[#A0A6B1] cursor-pointer disabled:cursor-not-allowed"
            >
              {submitting ? "Checking..." : "Join"}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="h-[38px] min-w-[92px] rounded-[8px] border border-[#8A9099] bg-white px-5 text-[14px] font-medium text-[#131619] transition-colors hover:bg-[#F2F4F7] cursor-pointer"
            >
              Cancel
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
