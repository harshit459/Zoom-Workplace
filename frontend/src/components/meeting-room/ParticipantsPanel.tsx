"use client";

import { useState } from "react";
import {
  Check,
  Copy,
  Hand,
  MessageSquare,
  Mic,
  MicOff,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  Search,
  UserCheck,
  UserMinus,
  Video,
  VideoOff,
  X,
} from "lucide-react";
import { getInitials } from "@/lib/formatters";
import type { ParticipantPublic } from "@/types/meeting";

interface ParticipantsPanelProps {
  open: boolean;
  participants: ParticipantPublic[];
  waitingParticipants?: ParticipantPublic[];
  selfId: string;
  isHost: boolean;
  inviteUrl: string;
  allowUnmute?: boolean;
  allowRename?: boolean;
  pinnedParticipantId?: string | null;
  hostBusy: boolean;
  raisedHandIds?: Set<string>;
  onClose: () => void;
  onMuteParticipant: (participantId: string) => Promise<void>;
  onRemoveParticipant: (participantId: string) => Promise<void>;
  onAdmitParticipant?: (participantId: string) => Promise<void>;
  onLowerHand?: (participantId: string) => Promise<void>;
  onLowerAllHands?: () => Promise<void>;
  onMessageParticipant?: (participantId: string) => void;
  onTogglePin?: (participantId: string) => void;
  onRenameParticipant?: (participantId: string, displayName: string) => boolean | void;
  onOpenInvite?: () => void;
  onMuteAll: (allowUnmute?: boolean) => Promise<void>;
}

export function ParticipantsPanel({
  open,
  participants,
  waitingParticipants = [],
  selfId,
  isHost,
  inviteUrl,
  allowUnmute = true,
  allowRename = true,
  pinnedParticipantId = null,
  hostBusy,
  raisedHandIds,
  onClose,
  onMuteParticipant,
  onRemoveParticipant,
  onAdmitParticipant,
  onLowerHand,
  onLowerAllHands,
  onMessageParticipant,
  onTogglePin,
  onRenameParticipant,
  onOpenInvite,
  onMuteAll,
}: ParticipantsPanelProps) {
  const [query, setQuery] = useState("");
  const [copied, setCopied] = useState(false);
  const [menuOpenId, setMenuOpenId] = useState<string | null>(null);
  const [muteAllDialogOpen, setMuteAllDialogOpen] = useState(false);
  const [allowUnmuteChoice, setAllowUnmuteChoice] = useState(allowUnmute);
  const [renameTarget, setRenameTarget] = useState<ParticipantPublic | null>(null);
  const [renameDraft, setRenameDraft] = useState("");

  if (!open) return null;

  const filtered = participants.filter((p) =>
    p.display_name.toLowerCase().includes(query.trim().toLowerCase())
  );
  const anyHandRaised = (raisedHandIds?.size ?? 0) > 0;

  return (
    <aside
      aria-label="Participants panel"
      className="fixed inset-0 z-50 flex h-[100dvh] w-full flex-col border-l border-[#2D3138] bg-[#1C1F24] text-white md:static md:z-auto md:h-full md:w-[320px] md:shrink-0"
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

      {/* Waiting Room Section (Host Only) */}
      {isHost && waitingParticipants.length > 0 && (
        <div className="border-b border-[#2D3138] bg-[#22252A] p-3">
          <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[#FCD34D]">
            Waiting Room ({waitingParticipants.length})
          </div>
          <div className="space-y-1.5">
            {waitingParticipants.map((wp) => (
              <div
                key={wp.id}
                className="flex items-center justify-between gap-2 rounded-[8px] bg-[#1C1F24] px-2.5 py-2"
              >
                <span className="truncate text-[12px] font-medium text-white">
                  {wp.display_name}
                </span>
                <div className="flex shrink-0 items-center gap-1">
                  {onAdmitParticipant && (
                    <button
                      type="button"
                      disabled={hostBusy}
                      onClick={() => void onAdmitParticipant(wp.id)}
                      className="inline-flex items-center gap-1 rounded-[6px] bg-[#0E72ED] px-2 py-1 text-[11px] font-medium text-white hover:bg-[#0B5ED7] cursor-pointer disabled:opacity-50"
                    >
                      <UserCheck className="h-3 w-3" />
                      Admit
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={hostBusy}
                    onClick={() => void onRemoveParticipant(wp.id)}
                    title={`Reject ${wp.display_name}`}
                    className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[#A0A6B1] hover:bg-[#E02828]/20 hover:text-[#F87171] cursor-pointer disabled:opacity-50"
                  >
                    <UserMinus className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Participant List */}
      <div className="flex-1 space-y-1 overflow-y-auto p-2.5">
        {filtered.map((p) => {
          const isSelf = p.id === selfId;
          const handRaised = Boolean(raisedHandIds?.has(p.id));
          const menuOpen = menuOpenId === p.id;
          return (
            <div
              key={p.id}
              className="relative flex items-center justify-between gap-2 rounded-[8px] px-2.5 py-2 transition-colors hover:bg-[#22252A]"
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
                {handRaised && (
                  <span
                    title={`${p.display_name} raised hand`}
                    className="flex h-6 w-6 items-center justify-center rounded-[6px] bg-[#F59E0B]/20 text-[#FCD34D]"
                  >
                    <Hand className="h-3.5 w-3.5" />
                  </span>
                )}

                {(!isSelf || (onRenameParticipant && (isHost || allowRename)) || onTogglePin) && (
                  <button
                    type="button"
                    aria-label={`More actions for ${p.display_name}`}
                    onClick={() => setMenuOpenId((prev) => (prev === p.id ? null : p.id))}
                    className="flex h-6 w-6 items-center justify-center rounded-[6px] text-[#A0A6B1] hover:bg-[#2D3138] hover:text-white cursor-pointer"
                  >
                    <MoreHorizontal className="h-3.5 w-3.5" />
                  </button>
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

              {menuOpen && (
                <div className="absolute right-2 top-11 z-40 w-[180px] rounded-[10px] border border-[#2D3138] bg-[#1C1F24] p-1.5 shadow-[0_12px_28px_rgba(0,0,0,0.5)]">
                  {onTogglePin && (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpenId(null);
                        onTogglePin(p.id);
                      }}
                      className="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[12px] text-white hover:bg-[#2D3138] cursor-pointer"
                    >
                      {pinnedParticipantId === p.id ? (
                        <>
                          <PinOff className="h-3.5 w-3.5 text-[#60A5FA]" />
                          Unpin
                        </>
                      ) : (
                        <>
                          <Pin className="h-3.5 w-3.5 text-[#A0A6B1]" />
                          Pin
                        </>
                      )}
                    </button>
                  )}
                  {onRenameParticipant && ((isSelf && (isHost || allowRename)) || (!isSelf && isHost)) && (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpenId(null);
                        setRenameTarget(p);
                        setRenameDraft(p.display_name);
                      }}
                      className="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[12px] text-white hover:bg-[#2D3138] cursor-pointer"
                    >
                      <Pencil className="h-3.5 w-3.5 text-[#A0A6B1]" />
                      Rename
                    </button>
                  )}
                  {!isSelf && onMessageParticipant && (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpenId(null);
                        onMessageParticipant(p.id);
                      }}
                      className="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[12px] text-white hover:bg-[#2D3138] cursor-pointer"
                    >
                      <MessageSquare className="h-3.5 w-3.5 text-[#60A5FA]" />
                      Chat Privately
                    </button>
                  )}
                  {!isSelf && isHost && !p.is_muted && (
                    <button
                      type="button"
                      disabled={hostBusy}
                      onClick={() => {
                        setMenuOpenId(null);
                        void onMuteParticipant(p.id);
                      }}
                      className="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[12px] text-white hover:bg-[#2D3138] cursor-pointer disabled:opacity-50"
                    >
                      <MicOff className="h-3.5 w-3.5 text-[#A0A6B1]" />
                      Mute
                    </button>
                  )}
                  {!isSelf && isHost && handRaised && onLowerHand && (
                    <button
                      type="button"
                      disabled={hostBusy}
                      onClick={() => {
                        setMenuOpenId(null);
                        void onLowerHand(p.id);
                      }}
                      className="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[12px] text-white hover:bg-[#2D3138] cursor-pointer disabled:opacity-50"
                    >
                      <Hand className="h-3.5 w-3.5 text-[#FCD34D]" />
                      Lower Hand
                    </button>
                  )}
                  {!isSelf && isHost && (
                    <button
                      type="button"
                      disabled={hostBusy}
                      onClick={() => {
                        setMenuOpenId(null);
                        void onRemoveParticipant(p.id);
                      }}
                      className="flex w-full items-center gap-2 rounded-[6px] px-2.5 py-1.5 text-left text-[12px] text-[#F87171] hover:bg-[#E02828]/20 cursor-pointer disabled:opacity-50"
                    >
                      <UserMinus className="h-3.5 w-3.5" />
                      Remove
                    </button>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Footer Actions */}
      <div className="flex flex-wrap items-center gap-2 border-t border-[#2D3138] p-3 pb-16 md:pb-3">
        <button
          type="button"
          onClick={async () => {
            if (onOpenInvite) {
              onOpenInvite();
              return;
            }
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
            onClick={() => {
              setAllowUnmuteChoice(allowUnmute);
              setMuteAllDialogOpen(true);
            }}
            className="flex h-[34px] flex-1 items-center justify-center rounded-[8px] bg-[#0E72ED] text-[12px] font-medium text-white transition-colors hover:bg-[#0B5ED7] cursor-pointer disabled:opacity-50"
          >
            Mute All
          </button>
        )}

        {isHost && anyHandRaised && onLowerAllHands && (
          <button
            type="button"
            disabled={hostBusy}
            onClick={() => void onLowerAllHands()}
            className="flex h-[32px] w-full items-center justify-center gap-1.5 rounded-[8px] border border-[#3A3F47] bg-[#22252A] text-[12px] font-medium text-[#FCD34D] transition-colors hover:bg-[#2D3138] cursor-pointer disabled:opacity-50"
          >
            <Hand className="h-3.5 w-3.5" />
            Lower All Hands
          </button>
        )}
      </div>

      {/* Mute All Confirmation Dialog */}
      {muteAllDialogOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setMuteAllDialogOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Mute all current and new participants"
            className="w-full max-w-[380px] rounded-[12px] border border-[#2D3138] bg-[#1C1F24] p-5 text-white shadow-[0_20px_50px_rgba(0,0,0,0.6)]"
          >
            <h3 className="text-[15px] font-semibold">
              Mute all current and new participants
            </h3>
            <p className="mt-1.5 text-[12px] text-[#A0A6B1]">
              Every non-host participant currently in the meeting will be muted.
            </p>

            <label className="mt-4 flex cursor-pointer items-center gap-2.5 text-[13px] text-[#E5E7EB]">
              <input
                type="checkbox"
                checked={allowUnmuteChoice}
                onChange={(e) => setAllowUnmuteChoice(e.target.checked)}
                className="h-4 w-4 rounded border-[#3A3F47] bg-[#131619] accent-[#0E72ED]"
              />
              <span>Allow participants to unmute themselves</span>
            </label>

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setMuteAllDialogOpen(false)}
                className="h-[34px] rounded-[8px] border border-[#3A3F47] bg-[#22252A] px-3.5 text-[12px] font-medium text-white hover:bg-[#2D3138] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={hostBusy}
                onClick={() => {
                  setMuteAllDialogOpen(false);
                  void onMuteAll(allowUnmuteChoice);
                }}
                className="h-[34px] rounded-[8px] bg-[#0E72ED] px-4 text-[12px] font-semibold text-white hover:bg-[#0B5ED7] cursor-pointer disabled:opacity-50"
              >
                Continue
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Rename Participant Dialog */}
      {renameTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setRenameTarget(null);
          }}
        >
          <form
            role="dialog"
            aria-modal="true"
            aria-label="Rename participant"
            onSubmit={(e) => {
              e.preventDefault();
              const trimmed = renameDraft.trim();
              if (!trimmed || !onRenameParticipant) return;
              onRenameParticipant(renameTarget.id, trimmed);
              setRenameTarget(null);
            }}
            className="w-full max-w-[360px] rounded-[12px] border border-[#2D3138] bg-[#1C1F24] p-5 text-white shadow-[0_20px_50px_rgba(0,0,0,0.6)]"
          >
            <h3 className="text-[15px] font-semibold">Rename</h3>
            <p className="mt-1 text-[12px] text-[#A0A6B1]">
              Enter a new screen name:
            </p>
            <input
              autoFocus
              value={renameDraft}
              onChange={(e) => setRenameDraft(e.target.value)}
              maxLength={60}
              placeholder="Screen name"
              className="mt-3 h-[38px] w-full rounded-[8px] border border-[#3A3F47] bg-[#131619] px-3 text-[13px] text-white placeholder:text-[#68687B] focus:border-[#0E72ED] focus:outline-none"
            />
            <div className="mt-4 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenameTarget(null)}
                className="h-[34px] rounded-[8px] border border-[#3A3F47] bg-[#22252A] px-3.5 text-[12px] font-medium text-white hover:bg-[#2D3138] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={!renameDraft.trim()}
                className="h-[34px] rounded-[8px] bg-[#0E72ED] px-4 text-[12px] font-semibold text-white hover:bg-[#0B5ED7] disabled:opacity-50 cursor-pointer"
              >
                Change
              </button>
            </div>
          </form>
        </div>
      )}
    </aside>
  );
}
