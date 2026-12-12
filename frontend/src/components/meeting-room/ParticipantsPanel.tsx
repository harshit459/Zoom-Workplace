"use client";

import { useState } from "react";
import { Check, Copy, Mic, MicOff, Search, UserMinus, Video, VideoOff, X } from "lucide-react";
import { getInitials } from "@/lib/formatters";
import type { ParticipantPublic } from "@/types/meeting";

interface ParticipantsPanelProps {
  open: boolean;
  participants: ParticipantPublic[];
  selfId: string;
  isHost: boolean;
  inviteUrl: string;
  hostBusy: boolean;
  onClose: () => void;
  onMuteParticipant: (participantId: string) => Promise<void>;
  onRemoveParticipant: (participantId: string) => Promise<void>;
  onMuteAll: () => Promise<void>;
}

export function ParticipantsPanel({
  open,
  participants,
  selfId,
  isHost,
  inviteUrl,
  hostBusy,
  onClose,
  onMuteParticipant,
  onRemoveParticipant,
  onMuteAll,
}: ParticipantsPanelProps) {
  const [query, setQuery] = useState("");
  const [copied, setCopied] = useState(false);

  if (!open) return null;

  const filtered = participants.filter((p) =>
    p.display_name.toLowerCase().includes(query.trim().toLowerCase())
  );

  return (
    <aside
      aria-label="Participants panel"
      className="fixed inset-y-0 right-0 z-30 flex w-full flex-col border-l border-[#2D3138] bg-[#1C1F24] text-white md:static md:w-[320px] md:shrink-0"
    >
      {/* Panel Header */}
      <div className="flex h-[48px] shrink-0 items-center justify-between border-b border-[#2D3138] px-4">
        <h2 className="text-[14px] font-semibold">
          Participants ({participants.length})
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close participants panel"
          className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[#A0A6B1] hover:bg-[#2D3138] hover:text-white cursor-pointer"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Search */}
      <div className="border-b border-[#2D3138] p-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#A0A6B1]" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Find a participant"
            className="h-[34px] w-full rounded-[8px] border border-[#2D3138] bg-[#131619] pl-8 pr-3 text-[13px] text-white placeholder:text-[#68687B] focus:border-[#0E72ED] focus:outline-none"
          />
        </div>
      </div>

      {/* Participant List */}
      <div className="flex-1 space-y-1 overflow-y-auto p-2.5">
        {filtered.map((p) => {
          const isSelf = p.id === selfId;
          return (
            <div
              key={p.id}
              className="group flex items-center justify-between gap-2 rounded-[8px] px-2.5 py-2 transition-colors hover:bg-[#22252A]"
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#2D3138] text-[12px] font-semibold text-white">
                  {getInitials(p.display_name)}
                </span>
                <div className="min-w-0">
                  <div className="truncate text-[13px] font-medium text-white">
                    {p.display_name}
                    {isSelf ? " (You)" : ""}
                  </div>
                  {p.is_host && (
                    <span className="text-[11px] font-medium text-[#60A5FA]">Host</span>
                  )}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                {isHost && !isSelf && (
                  <div className="flex items-center gap-1">
                    {!p.is_muted && (
                      <button
                        type="button"
                        disabled={hostBusy}
                        onClick={() => onMuteParticipant(p.id)}
                        title={`Mute ${p.display_name}`}
                        className="rounded-[6px] bg-[#2D3138] px-2 py-1 text-[11px] font-medium text-white hover:bg-[#0E72ED] cursor-pointer disabled:opacity-50"
                      >
                        Mute
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={hostBusy}
                      onClick={() => onRemoveParticipant(p.id)}
                      title={`Remove ${p.display_name}`}
                      className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[#A0A6B1] hover:bg-[#E02828]/20 hover:text-[#F87171] cursor-pointer disabled:opacity-50"
                    >
                      <UserMinus className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}

                {p.is_muted ? (
                  <MicOff className="h-4 w-4 text-[#E02828]" />
                ) : (
                  <Mic className="h-4 w-4 text-[#A0A6B1]" />
                )}
                {p.is_video_on ? (
                  <Video className="h-4 w-4 text-[#A0A6B1]" />
                ) : (
                  <VideoOff className="h-4 w-4 text-[#E02828]" />
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Footer Actions */}
      <div className="flex items-center gap-2 border-t border-[#2D3138] p-3">
        <button
          type="button"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(inviteUrl);
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            } catch {
              // Ignore
            }
          }}
          className="flex h-[34px] flex-1 items-center justify-center gap-1.5 rounded-[8px] border border-[#3A3F47] bg-[#22252A] text-[12px] font-medium text-white transition-colors hover:bg-[#2D3138] cursor-pointer"
        >
          {copied ? <Check className="h-3.5 w-3.5 text-[#23B559]" /> : <Copy className="h-3.5 w-3.5" />}
          {copied ? "Copied" : "Invite"}
        </button>

        {isHost && (
          <button
            type="button"
            disabled={hostBusy}
            onClick={onMuteAll}
            className="flex h-[34px] flex-1 items-center justify-center rounded-[8px] bg-[#0E72ED] text-[12px] font-medium text-white transition-colors hover:bg-[#0B5ED7] cursor-pointer disabled:opacity-50"
          >
            Mute All
          </button>
        )}
      </div>
    </aside>
  );
}
