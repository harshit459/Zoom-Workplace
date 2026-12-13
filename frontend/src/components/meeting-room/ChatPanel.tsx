"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  Check,
  ChevronDown,
  Lock,
  MessageSquare,
  MoreHorizontal,
  Send,
  ShieldCheck,
  Smile,
  Users,
  X,
} from "lucide-react";
import type { ChatMessagePublic, ChatPermission, ParticipantPublic } from "@/types/meeting";

interface ChatPanelProps {
  open: boolean;
  meetingTitle?: string;
  messages: ChatMessagePublic[];
  participants: ParticipantPublic[];
  selfId: string;
  isHost: boolean;
  chatPermission: ChatPermission;
  activeTargetId: string; // "everyone" | participant_id
  unreadByThread: Record<string, number>;
  wsConnected: boolean;
  hostBusy?: boolean;
  onSelectTarget: (targetId: string) => void;
  onSendMessage: (recipientId: string | null, content: string) => boolean;
  onUpdateChatPermission?: (permission: ChatPermission) => Promise<void> | void;
  onClose: () => void;
}

const QUICK_CHAT_EMOJIS = ["👍", "❤️", "😂", "🎉", "👏", "🙏"];

const CHAT_PERMISSION_OPTIONS: Array<{
  value: ChatPermission;
  label: string;
  description: string;
}> = [
  {
    value: "no_one",
    label: "No one",
    description: "Only the host can send chat messages.",
  },
  {
    value: "host_only",
    label: "Host and co-hosts",
    description: "Participants can only chat privately with the host.",
  },
  {
    value: "everyone",
    label: "Everyone",
    description: "Participants can message Meeting Group Chat only.",
  },
  {
    value: "everyone_and_direct",
    label: "Everyone and anyone directly",
    description: "Participants can message Everyone and send private direct messages.",
  },
];

export function ChatPanel({
  open,
  meetingTitle = "Meeting Chat",
  messages,
  participants,
  selfId,
  isHost,
  chatPermission,
  activeTargetId,
  unreadByThread,
  wsConnected,
  hostBusy = false,
  onSelectTarget,
  onSendMessage,
  onUpdateChatPermission,
  onClose,
}: ChatPanelProps) {
  const [draft, setDraft] = useState("");
  const [atBottom, setAtBottom] = useState(true);
  const [hasNewBelow, setHasNewBelow] = useState(false);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [recipientMenuOpen, setRecipientMenuOpen] = useState(false);
  const [visibilityInfoOpen, setVisibilityInfoOpen] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);

  const listRef = useRef<HTMLDivElement | null>(null);
  const recipientMenuRef = useRef<HTMLDivElement | null>(null);
  const visibilityInfoRef = useRef<HTMLDivElement | null>(null);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);

  const otherParticipants = useMemo(
    () => participants.filter((p) => p.id !== selfId),
    [participants, selfId]
  );

  const participantById = useMemo(() => {
    const map = new Map<string, ParticipantPublic>();
    for (const p of participants) map.set(p.id, p);
    return map;
  }, [participants]);

  // Include both currently joined participants and any historical DM partners who left
  const dmDirectory = useMemo(() => {
    const items: Array<{
      id: string;
      displayName: string;
      isHost: boolean;
      isOnline: boolean;
    }> = [];
    const seen = new Set<string>();

    for (const p of otherParticipants) {
      seen.add(p.id);
      items.push({
        id: p.id,
        displayName: p.display_name,
        isHost: p.is_host,
        isOnline: true,
      });
    }

    for (const m of messages) {
      if (!m.recipient_id) continue;
      const partnerId =
        m.sender_id === selfId ? m.recipient_id : m.recipient_id === selfId ? m.sender_id : null;
      if (!partnerId || seen.has(partnerId)) continue;
      seen.add(partnerId);
      const partnerName =
        m.sender_id === partnerId ? m.sender_name : (m.recipient_name ?? "Participant");
      items.push({
        id: partnerId,
        displayName: partnerName,
        isHost: m.sender_id === partnerId ? m.sender_is_host : false,
        isOnline: false,
      });
    }

    return items;
  }, [otherParticipants, messages, selfId]);

  const visibleMessages = useMemo(() => {
    if (activeTargetId === "everyone") {
      return messages.filter((m) => !m.recipient_id);
    }
    return messages.filter(
      (m) =>
        (m.sender_id === selfId && m.recipient_id === activeTargetId) ||
        (m.sender_id === activeTargetId && m.recipient_id === selfId)
    );
  }, [messages, activeTargetId, selfId]);

  const unreadInOtherThreads = useMemo(() => {
    let total = 0;
    for (const [threadId, count] of Object.entries(unreadByThread)) {
      if (threadId !== activeTargetId && count > 0) {
        total += count;
      }
    }
    return total;
  }, [unreadByThread, activeTargetId]);

  useEffect(() => {
    const el = listRef.current;
    if (!el) return;
    if (atBottom) {
      el.scrollTop = el.scrollHeight;
      setHasNewBelow(false);
    } else if (visibleMessages.length > 0) {
      setHasNewBelow(true);
    }
  }, [visibleMessages.length, atBottom, activeTargetId]);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (recipientMenuRef.current && !recipientMenuRef.current.contains(target)) {
        setRecipientMenuOpen(false);
      }
      if (visibilityInfoRef.current && !visibilityInfoRef.current.contains(target)) {
        setVisibilityInfoOpen(false);
      }
      if (moreMenuRef.current && !moreMenuRef.current.contains(target)) {
        setMoreMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setRecipientMenuOpen(false);
        setVisibilityInfoOpen(false);
        setMoreMenuOpen(false);
        setEmojiOpen(false);
      }
    };
    document.addEventListener("mousedown", onOutside);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (!open) return null;

  const activePartner = activeTargetId === "everyone" ? null : participantById.get(activeTargetId);
  const activePartnerName =
    activePartner?.display_name ??
    messages.find((m) => m.sender_id === activeTargetId)?.sender_name ??
    messages.find((m) => m.recipient_id === activeTargetId)?.recipient_name ??
    "Participant";

  const activeTargetLabel =
    activeTargetId === "everyone" ? "Meeting Group Chat" : activePartnerName;

  const activePermissionMeta =
    CHAT_PERMISSION_OPTIONS.find((opt) => opt.value === chatPermission) ??
    CHAT_PERMISSION_OPTIONS[3];

  // Check whether current user is allowed to send in this thread per server chat_permission
  let blockedReason: string | null = null;
  if (!wsConnected) {
    blockedReason = "Reconnecting to meeting chat...";
  } else if (!isHost) {
    if (chatPermission === "no_one") {
      blockedReason = "Chat is disabled by the host.";
    } else if (chatPermission === "host_only") {
      if (activeTargetId === "everyone" || !activePartner?.is_host) {
        blockedReason = "Participants can only chat with the host.";
      }
    } else if (chatPermission === "everyone" && activeTargetId !== "everyone") {
      blockedReason = "Direct messages are disabled by the host.";
    }
  }

  const canSend = blockedReason === null;

  const isEveryoneSendAllowed =
    isHost || chatPermission === "everyone" || chatPermission === "everyone_and_direct";

  const canSendDmTo = (entry: { isHost: boolean; isOnline: boolean }): boolean => {
    if (!entry.isOnline) return false;
    if (isHost) return true;
    if (chatPermission === "everyone_and_direct") return true;
    if (chatPermission === "host_only") return entry.isHost;
    return false;
  };

  const handleScroll = () => {
    const el = listRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 28;
    setAtBottom(nearBottom);
    if (nearBottom) setHasNewBelow(false);
  };

  const scrollToBottom = () => {
    const el = listRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    setAtBottom(true);
    setHasNewBelow(false);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draft.trim();
    if (!trimmed || !canSend) return;
    const ok = onSendMessage(activeTargetId === "everyone" ? null : activeTargetId, trimmed);
    if (ok) {
      setDraft("");
      setAtBottom(true);
      setEmojiOpen(false);
    }
  };

  return (
    <aside
      aria-label="Meeting chat panel"
      className="fixed inset-0 z-50 flex h-[100dvh] w-full flex-col border-l border-[#2D3138] bg-[#1C1F24] text-white md:static md:z-auto md:h-full md:w-[320px] md:shrink-0"
    >
      {/* Header */}
      <div className="flex h-[48px] shrink-0 items-center justify-between border-b border-[#2D3138] px-4">
        <div className="min-w-0">
          <h2 className="truncate text-[14px] font-semibold">
            {activeTargetId === "everyone" ? meetingTitle : activePartnerName}
          </h2>
        </div>

        <div className="flex items-center gap-1">
          {isHost && onUpdateChatPermission && (
            <div className="relative" ref={moreMenuRef}>
              <button
                type="button"
                onClick={() => setMoreMenuOpen((prev) => !prev)}
                aria-label="More chat options"
                aria-expanded={moreMenuOpen}
                aria-haspopup="menu"
                disabled={hostBusy}
                className={`flex h-7 w-7 items-center justify-center rounded-[6px] text-[#A0A6B1] hover:bg-[#2D3138] hover:text-white cursor-pointer disabled:opacity-50 ${
                  moreMenuOpen ? "bg-[#2D3138] text-white" : ""
                }`}
              >
                <MoreHorizontal className="h-4 w-4" />
              </button>

              {moreMenuOpen && (
                <div
                  role="menu"
                  aria-label="Participants Can Chat with"
                  className="absolute right-0 top-[34px] z-50 w-[238px] max-w-[calc(100vw-24px)] rounded-[10px] border border-[#2D3138] bg-[#1C1F24] p-1.5 shadow-[0_12px_32px_rgba(0,0,0,0.5)]"
                >
                  <div className="px-2.5 py-1.5 text-[11px] font-semibold text-[#A0A6B1]">
                    Participants Can Chat with:
                  </div>
                  {CHAT_PERMISSION_OPTIONS.map((option) => {
                    const selected = chatPermission === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        role="menuitemradio"
                        aria-checked={selected}
                        disabled={hostBusy}
                        onClick={() => {
                          setMoreMenuOpen(false);
                          if (!selected) {
                            void onUpdateChatPermission(option.value);
                          }
                        }}
                        className="flex w-full items-center justify-between gap-2 rounded-[7px] px-2.5 py-1.5 text-left text-[12px] text-[#E5E7EB] transition-colors hover:bg-[#2D3138] cursor-pointer disabled:opacity-50"
                      >
                        <span className="truncate">{option.label}</span>
                        <Check
                          className={`h-3.5 w-3.5 shrink-0 text-[#2D8CFF] ${
                            selected ? "opacity-100" : "opacity-0"
                          }`}
                        />
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={onClose}
            aria-label="Close chat panel"
            className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[#A0A6B1] hover:bg-[#2D3138] hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Active Conversation Context Bar */}
      {activeTargetId !== "everyone" && (
        <div className="flex items-center justify-between border-b border-[#2D3138] bg-[#22252A] px-3.5 py-2 text-[11px]">
          <span className="flex min-w-0 items-center gap-1.5 text-[#E5E7EB]">
            <Lock className="h-3.5 w-3.5 shrink-0 text-[#F87171]" />
            <span className="truncate">Direct message with {activePartnerName}</span>
          </span>
          <button
            type="button"
            onClick={() => onSelectTarget("everyone")}
            className="ml-2 shrink-0 font-medium text-[#60A5FA] hover:underline cursor-pointer"
          >
            Back to group
          </button>
        </div>
      )}

      {/* Messages */}
      <div
        ref={listRef}
        onScroll={handleScroll}
        className="relative flex-1 space-y-3 overflow-y-auto p-3.5"
      >
        {visibleMessages.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center px-4 text-center">
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-[#22252A] text-[#A0A6B1]">
              <MessageSquare className="h-5 w-5" />
            </span>
            <p className="mt-3 text-[13px] font-medium text-white">No messages yet</p>
            <p className="mt-1 text-[12px] text-[#A0A6B1]">
              {activeTargetId === "everyone"
                ? "Messages sent to Meeting Group Chat are visible to all participants."
                : `Private messages with ${activePartnerName} are only visible to you and ${activePartnerName}.`}
            </p>
          </div>
        ) : (
          visibleMessages.map((msg) => {
            const isSelf = msg.sender_id === selfId;
            const timeLabel = new Date(msg.created_at).toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            });
            return (
              <div key={msg.id} className="space-y-1">
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="truncate font-medium text-[#D1D5DB]">
                    {isSelf ? "You" : msg.sender_name}
                    {msg.sender_is_host && (
                      <span className="ml-1.5 text-[10px] text-[#60A5FA]">Host</span>
                    )}
                    {msg.recipient_id && (
                      <span className="ml-1.5 text-[10px] text-[#F87171]">(Direct Message)</span>
                    )}
                  </span>
                  <span className="shrink-0 tabular-nums text-[#68687B]">{timeLabel}</span>
                </div>
                <div
                  className={`rounded-[10px] px-3 py-2 text-[13px] leading-snug break-words ${
                    isSelf
                      ? "bg-[#2C323D] text-[#F3F4F6] border border-[#3A414E]"
                      : "bg-[#22252A] text-[#E5E7EB]"
                  }`}
                >
                  {msg.content}
                </div>
              </div>
            );
          })
        )}

        {hasNewBelow && (
          <button
            type="button"
            onClick={scrollToBottom}
            className="sticky bottom-2 left-1/2 flex -translate-x-1/2 items-center gap-1 rounded-full bg-[#0E72ED] px-3 py-1 text-[11px] font-medium text-white shadow-md cursor-pointer"
          >
            <ArrowDown className="h-3 w-3" />
            New messages
          </button>
        )}
      </div>

      {/* Who can see your messages? + To: Recipient Dropdown + Compose area */}
      <form onSubmit={handleSubmit} className="relative border-t border-[#2D3138] pb-16 md:pb-0">
        {/* Clickable "Who can see your messages?" bar */}
        <div
          ref={visibilityInfoRef}
          className="relative border-b border-[#2D3138] bg-[#22252A] px-3 py-1.5"
        >
          <button
            type="button"
            onClick={() => setVisibilityInfoOpen((prev) => !prev)}
            aria-expanded={visibilityInfoOpen}
            className="flex w-full items-center justify-center gap-1.5 text-[11px] text-[#A0A6B1] transition-colors hover:text-white cursor-pointer"
          >
            {activeTargetId === "everyone" ? (
              <>
                <ShieldCheck className="h-3.5 w-3.5 shrink-0 text-[#60A5FA]" />
                <span>Who can see your messages?</span>
              </>
            ) : (
              <>
                <Lock className="h-3.5 w-3.5 shrink-0 text-[#F87171]" />
                <span>Who can see your messages? Only you &amp; {activePartnerName}</span>
              </>
            )}
          </button>

          {visibilityInfoOpen && (
            <div
              role="dialog"
              aria-label="Message visibility information"
              className="absolute bottom-[34px] left-3 right-3 z-50 rounded-[10px] border border-[#2D3138] bg-[#1C1F24] p-3 text-[12px] text-[#E5E7EB] shadow-[0_12px_32px_rgba(0,0,0,0.5)]"
            >
              <p className="font-semibold text-white">Who can see your messages?</p>
              <p className="mt-1 leading-snug text-[#A0A6B1]">
                {activeTargetId === "everyone"
                  ? "Messages sent to Meeting Group Chat are visible to everyone in this meeting."
                  : `Direct messages in this conversation are visible only to you and ${activePartnerName}. Other guests and the host cannot read private messages between other participants.`}
              </p>
              <div className="mt-2 border-t border-[#2D3138] pt-2 text-[11px] text-[#A0A6B1]">
                Host setting:{" "}
                <span className="font-medium text-[#E5E7EB]">{activePermissionMeta.label}</span>
              </div>
            </div>
          )}
        </div>

        {/* Zoom-style "To: Meeting Group Chat" Recipient Dropdown */}
        <div className="relative flex items-center gap-1.5 px-3 pt-2.5" ref={recipientMenuRef}>
          <span className="text-[12px] text-[#A0A6B1]">To:</span>
          <button
            type="button"
            onClick={() => setRecipientMenuOpen((prev) => !prev)}
            aria-label={`Select chat recipient. Current: ${activeTargetLabel}`}
            aria-expanded={recipientMenuOpen}
            aria-haspopup="listbox"
            className="flex max-w-[230px] items-center gap-1.5 rounded-[6px] bg-[#22252A] px-2.5 py-1 text-[12px] font-medium text-[#60A5FA] transition-colors hover:bg-[#2D3138] cursor-pointer"
          >
            {activeTargetId === "everyone" ? (
              <Users className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <Lock className="h-3 w-3 shrink-0 text-[#F87171]" />
            )}
            <span className="truncate">{activeTargetLabel}</span>
            {unreadInOtherThreads > 0 && (
              <span
                aria-label={`${unreadInOtherThreads} unread messages in other chats`}
                className="rounded-full bg-[#0E72ED] px-1.5 text-[10px] font-semibold text-white"
              >
                {unreadInOtherThreads}
              </span>
            )}
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[#A0A6B1]" />
          </button>

          {recipientMenuOpen && (
            <div
              role="listbox"
              aria-label="Chat recipients"
              className="absolute bottom-[34px] left-3 z-50 w-[264px] max-w-[calc(100vw-24px)] rounded-[10px] border border-[#2D3138] bg-[#1C1F24] p-1.5 shadow-[0_12px_32px_rgba(0,0,0,0.55)]"
            >
              <button
                type="button"
                role="option"
                aria-selected={activeTargetId === "everyone"}
                onClick={() => {
                  onSelectTarget("everyone");
                  setRecipientMenuOpen(false);
                }}
                className="flex w-full items-center justify-between gap-2 rounded-[7px] px-2.5 py-2 text-left text-[12px] transition-colors hover:bg-[#2D3138] cursor-pointer"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <Users className="h-4 w-4 shrink-0 text-[#60A5FA]" />
                  <span className="truncate font-medium text-white">Meeting Group Chat</span>
                  {!isEveryoneSendAllowed && (
                    <span className="shrink-0 text-[10px] text-[#68687B]">(Read only)</span>
                  )}
                </span>
                <span className="flex shrink-0 items-center gap-1.5">
                  {(unreadByThread["everyone"] ?? 0) > 0 && activeTargetId !== "everyone" && (
                    <span className="rounded-full bg-[#0E72ED] px-1.5 text-[10px] font-semibold text-white">
                      {unreadByThread["everyone"]}
                    </span>
                  )}
                  {activeTargetId === "everyone" && (
                    <Check className="h-3.5 w-3.5 text-[#2D8CFF]" />
                  )}
                </span>
              </button>

              {dmDirectory.length > 0 && (
                <>
                  <div className="my-1 border-t border-[#2D3138]" />
                  <div className="px-2.5 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#68687B]">
                    Direct message
                  </div>
                  <div className="max-h-[180px] space-y-0.5 overflow-y-auto">
                    {dmDirectory.map((entry) => {
                      const active = activeTargetId === entry.id;
                      const unread = unreadByThread[entry.id] ?? 0;
                      const allowed = canSendDmTo(entry);
                      return (
                        <button
                          key={entry.id}
                          type="button"
                          role="option"
                          aria-selected={active}
                          onClick={() => {
                            onSelectTarget(entry.id);
                            setRecipientMenuOpen(false);
                          }}
                          className="flex w-full items-center justify-between gap-2 rounded-[7px] px-2.5 py-1.5 text-left text-[12px] transition-colors hover:bg-[#2D3138] cursor-pointer"
                        >
                          <span className="flex min-w-0 items-center gap-2">
                            <span
                              className={`truncate ${
                                allowed || active ? "text-[#E5E7EB]" : "text-[#68687B]"
                              }`}
                            >
                              {entry.displayName}
                            </span>
                            {entry.isHost && (
                              <span className="shrink-0 text-[10px] font-medium text-[#60A5FA]">
                                Host
                              </span>
                            )}
                            {!entry.isOnline && (
                              <span className="shrink-0 text-[10px] text-[#68687B]">(Left)</span>
                            )}
                            {entry.isOnline && !allowed && (
                              <span className="shrink-0 text-[10px] text-[#68687B]">
                                (Restricted)
                              </span>
                            )}
                          </span>
                          <span className="flex shrink-0 items-center gap-1.5">
                            {unread > 0 && !active && (
                              <span className="rounded-full bg-[#0E72ED] px-1.5 text-[10px] font-semibold text-white">
                                {unread}
                              </span>
                            )}
                            {active && <Check className="h-3.5 w-3.5 text-[#2D8CFF]" />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        {emojiOpen && (
          <div className="absolute bottom-[92px] left-3 z-40 flex items-center gap-1 rounded-[10px] border border-[#2D3138] bg-[#22252A] p-1.5 shadow-lg">
            {QUICK_CHAT_EMOJIS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                onClick={() => {
                  setDraft((prev) => `${prev}${emoji}`);
                  setEmojiOpen(false);
                }}
                className="flex h-7 w-7 items-center justify-center rounded hover:bg-[#2D3138] text-[15px] cursor-pointer"
              >
                {emoji}
              </button>
            ))}
          </div>
        )}

        <div className="p-3">
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            disabled={!canSend}
            maxLength={2000}
            placeholder={
              blockedReason
                ? blockedReason
                : activeTargetId === "everyone"
                  ? "Type message here ..."
                  : `Message ${activePartnerName} (Privately)`
            }
            className="w-full bg-transparent text-[13px] text-white placeholder:text-[#68687B] focus:outline-none disabled:opacity-50"
          />
          <div className="mt-2.5 flex items-center justify-between">
            <button
              type="button"
              disabled={!canSend}
              onClick={() => setEmojiOpen((prev) => !prev)}
              aria-label="Insert emoji"
              className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[#A0A6B1] hover:bg-[#2D3138] hover:text-white disabled:opacity-40 cursor-pointer"
            >
              <Smile className="h-4 w-4" />
            </button>
            <button
              type="submit"
              disabled={!canSend || !draft.trim()}
              aria-label="Send message"
              className="flex h-7 w-7 items-center justify-center rounded-[6px] bg-[#0E72ED] text-white transition-colors hover:bg-[#0B5ED7] disabled:bg-[#2D3138] disabled:text-[#68687B] cursor-pointer disabled:cursor-not-allowed"
            >
              <Send className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </form>
    </aside>
  );
}
