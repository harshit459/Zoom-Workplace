"use client";

import { useEffect, useState } from "react";
import { Check, Copy, Link2, X } from "lucide-react";
import { formatMeetingCode } from "@/lib/formatters";

interface InviteModalProps {
  open: boolean;
  meetingTitle: string;
  meetingCode: string;
  inviteUrl: string;
  onClose: () => void;
}

export function InviteModal({
  open,
  meetingTitle,
  meetingCode,
  inviteUrl,
  onClose,
}: InviteModalProps) {
  const [copiedField, setCopiedField] = useState<"url" | "id" | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const formattedCode = formatMeetingCode(meetingCode);

  const copyText = async (value: string, field: "url" | "id") => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(field);
      setTimeout(() => {
        setCopiedField((prev) => (prev === field ? null : prev));
      }, 2000);
    } catch {
      // Clipboard API may be unavailable in restricted contexts
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Invite people to join meeting"
        className="w-full max-w-[440px] rounded-[12px] border border-[#2D3138] bg-[#1C1F24] text-white shadow-[0_20px_50px_rgba(0,0,0,0.6)]"
      >
        <div className="flex items-center justify-between border-b border-[#2D3138] px-5 py-3.5">
          <h2 className="text-[15px] font-semibold">Invite people to join</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close invite dialog"
            className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[#A0A6B1] hover:bg-[#2D3138] hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          <div>
            <p className="text-[13px] font-medium text-white">{meetingTitle}</p>
            <p className="mt-0.5 text-[12px] text-[#A0A6B1]">
              Share the meeting ID or invitation link with participants.
            </p>
          </div>

          <div className="space-y-1.5">
            <label className="text-[11px] font-semibold uppercase tracking-wider text-[#A0A6B1]">
              Meeting ID
            </label>
            <div className="flex items-center gap-2">
              <div className="flex h-[38px] flex-1 items-center rounded-[8px] border border-[#2D3138] bg-[#131619] px-3 text-[13px] font-medium tabular-nums text-[#E5E7EB]">
                {formattedCode}
              </div>
              <button
                type="button"
                onClick={() => void copyText(formattedCode, "id")}
                className="flex h-[38px] shrink-0 items-center gap-1.5 rounded-[8px] border border-[#3A3F47] bg-[#22252A] px-3 text-[12px] font-medium text-white transition-colors hover:bg-[#2D3138] cursor-pointer"
              >
                {copiedField === "id" ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[#23B559]" />
                    Copied
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    Copy ID
                  </>
                )}
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-[11px] font-semibold uppercase tracking-wider text-[#A0A6B1]">
              Invitation Link
            </label>
            <div className="flex items-center gap-2">
              <div className="flex h-[38px] min-w-0 flex-1 items-center gap-2 rounded-[8px] border border-[#2D3138] bg-[#131619] px-3 text-[12px] text-[#D1D5DB]">
                <Link2 className="h-3.5 w-3.5 shrink-0 text-[#60A5FA]" />
                <span className="truncate">{inviteUrl}</span>
              </div>
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="h-[36px] rounded-[8px] border border-[#3A3F47] bg-[#22252A] px-4 text-[13px] font-medium text-white hover:bg-[#2D3138] cursor-pointer"
            >
              Close
            </button>
            <button
              type="button"
              onClick={() => void copyText(inviteUrl, "url")}
              className="flex h-[36px] items-center gap-1.5 rounded-[8px] bg-[#0E72ED] px-4 text-[13px] font-medium text-white hover:bg-[#0B5ED7] cursor-pointer"
            >
              {copiedField === "url" ? (
                <>
                  <Check className="h-4 w-4" />
                  Copied Invite Link
                </>
              ) : (
                <>
                  <Copy className="h-4 w-4" />
                  Copy Invite Link
                </>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
