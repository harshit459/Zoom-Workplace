"use client";

import { useEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  MessageSquare,
  MicOff,
  MonitorUp,
  PhoneOff,
  Smile,
  Video,
  X,
} from "lucide-react";
import type { ChatPermission, MeetingSummary, UpdateMeetingSettingsRequest } from "@/types/meeting";

export function CheckeredShieldIcon({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M12 2.4 4.5 5.4v6c0 4.8 3.2 8.7 7.5 10.2 4.3-1.5 7.5-5.4 7.5-10.2v-6L12 2.4Z"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinejoin="round"
      />
      <clipPath id="checkered-shield-inner">
        <path d="M12 4.6 6.4 6.9v4.5c0 3.7 2.4 6.7 5.6 8 3.2-1.3 5.6-4.3 5.6-8V6.9L12 4.6Z" />
      </clipPath>
      <g clipPath="url(#checkered-shield-inner)">
        <rect x="6" y="4" width="6" height="8" fill="currentColor" />
        <rect x="12" y="12" width="6" height="8" fill="currentColor" />
      </g>
    </svg>
  );
}

interface HostControlsProps {
  meeting: MeetingSummary;
  onUpdateSettings: (patch: UpdateMeetingSettingsRequest) => Promise<void>;
  onMuteAll: () => Promise<void>;
  onEndMeetingForAll: () => Promise<void>;
  busy: boolean;
  hideTrigger?: boolean;
  externalOpenRequest?: { view: "root" | "share"; nonce: number } | null;
}

function ToggleRow({
  label,
  checked,
  disabled,
  icon: Icon,
  onToggle,
}: {
  label: string;
  checked: boolean;
  disabled?: boolean;
  icon?: React.ComponentType<{ className?: string }>;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={onToggle}
      className="flex w-full items-center justify-between rounded-[7px] px-1.5 py-1.5 text-[13px] text-[#E5E7EB] hover:bg-[#2D3138] cursor-pointer disabled:opacity-50"
    >
      <span className="flex items-center gap-2.5">
        {Icon && <Icon className="h-4 w-4 text-[#A0A6B1]" />}
        {label}
      </span>
      <span
        className={`inline-flex h-[20px] w-[36px] shrink-0 items-center rounded-full p-0.5 transition-colors ${
          checked ? "bg-[#0E72ED] justify-end" : "bg-[#68687B] justify-start"
        }`}
      >
        <span className="h-4 w-4 rounded-full bg-white" />
      </span>
    </button>
  );
}

const CHAT_PERMISSION_LABELS: { value: ChatPermission; label: string }[] = [
  { value: "no_one", label: "No one" },
  { value: "host_only", label: "Host only" },
  { value: "everyone", label: "Everyone" },
  { value: "everyone_and_direct", label: "Everyone & Direct" },
];

export function HostControls({
  meeting,
  onUpdateSettings,
  onMuteAll,
  onEndMeetingForAll,
  busy,
  hideTrigger = false,
  externalOpenRequest = null,
}: HostControlsProps) {
  const [open, setOpen] = useState(false);
  const [activeView, setActiveView] = useState<"root" | "share">("root");
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!externalOpenRequest) return;
    setActiveView(externalOpenRequest.view);
    setOpen(true);
  }, [externalOpenRequest]);

  useEffect(() => {
    if (!open) return;
    const onOutside = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onOutside);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const waitingRoom = Boolean(meeting.waiting_room_enabled);
  const isLocked = Boolean(meeting.is_locked);
  const allowUnmute = meeting.allow_unmute ?? true;
  const allowVideo = meeting.allow_video ?? true;
  const allowShare = meeting.allow_screen_share ?? true;
  const allowReactions = meeting.allow_reactions ?? true;
  const allowRename = meeting.allow_rename ?? true;
  const chatPermission = meeting.chat_permission ?? "everyone_and_direct";

  return (
    <div className="relative" ref={ref}>
      {!hideTrigger && (
        <button
          type="button"
          onClick={() => {
            setOpen((prev) => {
              const next = !prev;
              if (next) setActiveView("root");
              return next;
            });
          }}
          className={`flex flex-col items-center justify-center gap-1 rounded-[8px] px-2 py-1.5 transition-colors cursor-pointer sm:px-3 ${
            open ? "bg-[#2D3138] text-white" : "text-[#E5E7EB] hover:bg-[#2D3138]"
          }`}
        >
          <CheckeredShieldIcon className="h-[19px] w-[19px]" />
          <span className="whitespace-nowrap text-[10px] font-medium sm:text-[11px]">
            <span className="sm:hidden">Host</span>
            <span className="hidden sm:inline">Host tools</span>
          </span>
        </button>
      )}

      {open && (
        <div
          role="dialog"
          aria-label="Host tools"
          className="fixed inset-x-3 bottom-[68px] z-50 max-h-[calc(100dvh-140px)] overflow-y-auto rounded-[12px] border border-[#2D3138] bg-[#1C1F24] text-white shadow-[0_16px_40px_rgba(0,0,0,0.55)] sm:absolute sm:inset-x-auto sm:bottom-[62px] sm:left-1/2 sm:w-[300px] sm:-translate-x-1/2"
        >
          {/* Header */}
          <div className="flex items-center justify-between border-b border-[#2D3138] px-4 py-3">
            {activeView === "share" ? (
              <button
                type="button"
                onClick={() => setActiveView("root")}
                className="flex items-center gap-1.5 text-[14px] font-semibold text-white hover:text-[#D1D5DB] cursor-pointer"
              >
                <ChevronLeft className="h-4 w-4 text-[#A0A6B1]" />
                <span>Share</span>
              </button>
            ) : (
              <span className="text-[14px] font-semibold">Host tools</span>
            )}
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close host tools"
              className="flex h-6 w-6 items-center justify-center rounded text-[#A0A6B1] hover:bg-[#2D3138] hover:text-white cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {activeView === "share" ? (
            <div className="space-y-2 p-3">
              <ToggleRow
                label="Allow participants to share screen"
                icon={MonitorUp}
                checked={allowShare}
                disabled={busy}
                onToggle={() => void onUpdateSettings({ allow_screen_share: !allowShare })}
              />
              <p className="px-1.5 text-[11px] leading-snug text-[#A0A6B1]">
                When disabled, only the host can share their screen. Active participant screen
                shares are stopped by the server.
              </p>
            </div>
          ) : (
          <div className="max-h-[70vh] space-y-3 overflow-y-auto p-3">
            {/* Meeting controls */}
            <div>
              <div className="mb-1.5 px-1 text-[11px] font-medium text-[#A0A6B1]">
                Meeting controls
              </div>
              <div className="space-y-1">
                <ToggleRow
                  label="Waiting room"
                  checked={waitingRoom}
                  disabled={busy}
                  onToggle={() => void onUpdateSettings({ waiting_room_enabled: !waitingRoom })}
                />
                <ToggleRow
                  label="Lock meeting"
                  checked={isLocked}
                  disabled={busy}
                  onToggle={() => void onUpdateSettings({ is_locked: !isLocked })}
                />
              </div>
            </div>

            <div className="border-t border-[#2D3138]" />

            {/* Participant permissions */}
            <div>
              <div className="mb-1.5 flex items-center justify-between px-1">
                <span className="text-[11px] font-medium text-[#A0A6B1]">
                  Participant permissions
                </span>
                <button
                  type="button"
                  disabled={
                    busy ||
                    (!allowUnmute &&
                      !allowVideo &&
                      !allowShare &&
                      !allowReactions &&
                      chatPermission === "no_one")
                  }
                  onClick={() =>
                    void onUpdateSettings({
                      allow_unmute: false,
                      allow_video: false,
                      allow_screen_share: false,
                      allow_reactions: false,
                      chat_permission: "no_one",
                    })
                  }
                  className="rounded-full bg-[#2D3138] px-2.5 py-0.5 text-[11px] font-medium text-[#60A5FA] hover:bg-[#3A3F47] cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed"
                >
                  Turn all off
                </button>
              </div>
              <div className="space-y-1">
                <ToggleRow
                  label="Unmute self"
                  icon={MicOff}
                  checked={allowUnmute}
                  disabled={busy}
                  onToggle={() => void onUpdateSettings({ allow_unmute: !allowUnmute })}
                />
                <ToggleRow
                  label="Start video"
                  icon={Video}
                  checked={allowVideo}
                  disabled={busy}
                  onToggle={() => void onUpdateSettings({ allow_video: !allowVideo })}
                />
                <ToggleRow
                  label="Reactions"
                  icon={Smile}
                  checked={allowReactions}
                  disabled={busy}
                  onToggle={() => void onUpdateSettings({ allow_reactions: !allowReactions })}
                />
                <ToggleRow
                  label="Rename self"
                  checked={allowRename}
                  disabled={busy}
                  onToggle={() => void onUpdateSettings({ allow_rename: !allowRename })}
                />
                <button
                  type="button"
                  onClick={() => setActiveView("share")}
                  className="flex w-full items-center justify-between rounded-[7px] px-1.5 py-1.5 text-[13px] text-[#E5E7EB] hover:bg-[#2D3138] cursor-pointer"
                >
                  <span className="flex items-center gap-2.5">
                    <MonitorUp className="h-4 w-4 text-[#A0A6B1]" />
                    Share
                  </span>
                  <span className="flex items-center gap-1.5 text-[11px] text-[#A0A6B1]">
                    <span>{allowShare ? "On" : "Off"}</span>
                    <ChevronRight className="h-3.5 w-3.5" />
                  </span>
                </button>
              </div>

              <div className="mt-2 px-1.5">
                <label className="mb-1 flex items-center gap-2 text-[12px] text-[#A0A6B1]">
                  <MessageSquare className="h-3.5 w-3.5" />
                  Allow participants to chat with
                </label>
                <select
                  value={chatPermission}
                  disabled={busy}
                  onChange={(e) =>
                    void onUpdateSettings({
                      chat_permission: e.target.value as ChatPermission,
                    })
                  }
                  className="h-[34px] w-full rounded-[8px] border border-[#2D3138] bg-[#131619] px-2.5 text-[12px] text-white focus:border-[#0E72ED] focus:outline-none"
                >
                  {CHAT_PERMISSION_LABELS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="border-t border-[#2D3138] pt-2 space-y-1">
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  setOpen(false);
                  await onMuteAll();
                }}
                className="flex w-full items-center gap-2.5 rounded-[7px] px-2 py-2 text-left text-[13px] text-white transition-colors hover:bg-[#2D3138] cursor-pointer disabled:opacity-50"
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
                className="flex w-full items-center gap-2.5 rounded-[7px] px-2 py-2 text-left text-[13px] text-[#F87171] transition-colors hover:bg-[#E02828]/20 cursor-pointer disabled:opacity-50"
              >
                <PhoneOff className="h-4 w-4" />
                End Meeting for All
              </button>
            </div>
          </div>
          )}
        </div>
      )}
    </div>
  );
}
