"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, ChevronDown, ChevronUp, Copy, Plus, X } from "lucide-react";
import { ApiClientError, scheduleMeeting } from "@/lib/api";
import { formatLocalDateTime, formatMeetingCode } from "@/lib/formatters";
import { getStoredDisplayName, setHostSecret, setStoredDisplayName } from "@/lib/storage";
import type { ChatPermission, MeetingSummary } from "@/types/meeting";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";

interface ScheduleFormProps {
  initialDate?: string;
  initialTime?: string; // "HH:MM" 24h
  onSuccess?: (meeting: MeetingSummary) => void;
  onCancel?: () => void;
}

const TIME_SLOTS_12H = Array.from({ length: 48 }, (_, i) => {
  const hour24 = Math.floor(i / 4);
  const hour12 = hour24 === 0 ? 12 : hour24 > 12 ? hour24 - 12 : hour24;
  const min = String((i % 4) * 15).padStart(2, "0");
  return `${hour12}:${min}`;
});

function defaultStartParts(
  initialDate?: string,
  initialTime?: string
): { date: string; time12: string; ampm: "AM" | "PM" } {
  let d = new Date(Date.now() + 60 * 60_000);
  if (initialDate && initialTime) {
    const parsed = new Date(`${initialDate}T${initialTime}:00`);
    if (!Number.isNaN(parsed.getTime())) d = parsed;
  }
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const h24 = d.getHours();
  const m = Math.floor(d.getMinutes() / 15) * 15;
  const ampm: "AM" | "PM" = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return {
    date: initialDate || `${year}-${month}-${day}`,
    time12: `${h12}:${String(m).padStart(2, "0")}`,
    ampm,
  };
}

function toIsoFromParts(date: string, time12: string, ampm: "AM" | "PM"): string | null {
  if (!date || !time12) return null;
  const [hStr, mStr] = time12.split(":");
  let h24 = Number(hStr);
  const mins = Number(mStr);
  if (Number.isNaN(h24) || Number.isNaN(mins)) return null;
  if (ampm === "AM") {
    if (h24 === 12) h24 = 0;
  } else if (h24 !== 12) {
    h24 += 12;
  }
  const localDate = new Date(
    `${date}T${String(h24).padStart(2, "0")}:${String(mins).padStart(2, "0")}:00`
  );
  if (Number.isNaN(localDate.getTime())) return null;
  return localDate.toISOString();
}

const COMMON_TIMEZONES = [
  "Asia/Kolkata",
  "UTC",
  "America/New_York",
  "America/Chicago",
  "America/Los_Angeles",
  "Europe/London",
  "Europe/Berlin",
  "Asia/Singapore",
  "Asia/Tokyo",
  "Australia/Sydney",
];

export function ScheduleForm({
  initialDate,
  initialTime,
  onSuccess,
  onCancel,
}: ScheduleFormProps) {
  const [title, setTitle] = useState("Zoom Meeting");
  const [description, setDescription] = useState("");
  const [showDescription, setShowDescription] = useState(false);
  const [hostName, setHostName] = useState("Guest");
  const [date, setDate] = useState("");
  const [time12, setTime12] = useState("10:00");
  const [ampm, setAmpm] = useState<"AM" | "PM">("AM");
  const [durationHours, setDurationHours] = useState(0);
  const [durationMinutes, setDurationMinutes] = useState(30);
  const [timezoneName, setTimezoneName] = useState("UTC");

  // Zoom Security & Options mapped to real backend columns
  const [waitingRoom, setWaitingRoom] = useState(false);
  const [allowVideo, setAllowVideo] = useState(true);
  const [allowUnmute, setAllowUnmute] = useState(true);
  const [allowScreenShare, setAllowScreenShare] = useState(true);
  const [allowRename, setAllowRename] = useState(true);
  const [chatPermission, setChatPermission] =
    useState<ChatPermission>("everyone_and_direct");
  const [showOptions, setShowOptions] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdMeeting, setCreatedMeeting] = useState<MeetingSummary | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const stored = getStoredDisplayName();
    setHostName(stored);
    setTitle(`${stored}'s Zoom Meeting`);
    const parts = defaultStartParts(initialDate, initialTime);
    setDate(parts.date);
    setTime12(parts.time12);
    setAmpm(parts.ampm);
    try {
      setTimezoneName(Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
    } catch {
      setTimezoneName("UTC");
    }
  }, [initialDate, initialTime]);

  const timezoneOptions = useMemo(() => {
    return Array.from(new Set([timezoneName, ...COMMON_TIMEZONES]));
  }, [timezoneName]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedTitle = title.trim();
    const trimmedHost = hostName.trim();
    if (!trimmedTitle) {
      setError("Meeting topic is required.");
      return;
    }
    if (!trimmedHost) {
      setError("Host display name is required.");
      return;
    }

    const totalDuration = durationHours * 60 + durationMinutes;
    if (totalDuration < 15 || totalDuration > 480) {
      setError("Duration must be between 15 minutes and 8 hours.");
      return;
    }

    const isoStart = toIsoFromParts(date, time12, ampm);
    if (!isoStart) {
      setError("Please select a valid date and start time.");
      return;
    }
    if (new Date(isoStart).getTime() < Date.now() - 60_000) {
      setError("Scheduled start time must be in the future.");
      return;
    }

    setSubmitting(true);
    try {
      setStoredDisplayName(trimmedHost);
      const res = await scheduleMeeting({
        title: trimmedTitle,
        description: description.trim() || null,
        host_display_name: trimmedHost,
        scheduled_start_at: isoStart,
        duration_minutes: totalDuration,
        waiting_room_enabled: waitingRoom,
        allow_unmute: allowUnmute,
        allow_video: allowVideo,
        allow_screen_share: allowScreenShare,
        allow_rename: allowRename,
        chat_permission: chatPermission,
      });
      setHostSecret(res.meeting.meeting_code, res.host_secret);
      setCreatedMeeting(res.meeting);
      onSuccess?.(res.meeting);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
      } else {
        setError("Failed to schedule meeting. Please try again.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (createdMeeting) {
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    const inviteUrl = origin
      ? `${origin}/join/${createdMeeting.invite_token}`
      : createdMeeting.invite_url;

    return (
      <div className="space-y-4">
        <div className="rounded-[10px] border border-[#D1FAE5] bg-[#ECFDF5] p-4">
          <p className="text-[14px] font-semibold text-[#065F46]">Meeting Scheduled</p>
          <p className="mt-0.5 text-[13px] text-[#047857]">{createdMeeting.title}</p>
        </div>

        <div className="space-y-2.5 rounded-[10px] border border-[#E5E7EB] bg-[#F7F8FA] p-4 text-[13px]">
          <div className="flex justify-between gap-2">
            <span className="text-[#68687B]">When</span>
            <span className="font-medium text-[#131619]">
              {formatLocalDateTime(createdMeeting.scheduled_start_at)} (
              {createdMeeting.duration_minutes} min)
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-[#68687B]">Meeting ID</span>
            <span className="tabular-nums font-semibold text-[#131619]">
              {formatMeetingCode(createdMeeting.meeting_code)}
            </span>
          </div>
          <div className="flex justify-between gap-2">
            <span className="text-[#68687B]">Security</span>
            <span className="font-medium text-[#131619]">
              {createdMeeting.waiting_room_enabled ? "Waiting Room enabled" : "Direct join"}
            </span>
          </div>
          <div className="pt-1">
            <span className="block text-[#68687B]">Invite Link</span>
            <span className="mt-0.5 block truncate text-[12px] text-[#0E72ED]">{inviteUrl}</span>
          </div>
        </div>

        <div className="flex justify-end gap-2.5 pt-1">
          <Button
            variant="outline"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(inviteUrl);
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              } catch {
                // Ignore
              }
            }}
          >
            {copied ? <Check className="h-4 w-4 text-[#23B559]" /> : <Copy className="h-4 w-4" />}
            {copied ? "Copied!" : "Copy Invitation"}
          </Button>
          {onCancel && <Button onClick={onCancel}>Done</Button>}
        </div>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {/* Topic */}
      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-[124px_1fr] sm:items-center">
        <label className="text-[13px] font-medium text-[#131619]">
          <span className="text-[#E02828]">* </span>Topic
        </label>
        <div className="space-y-1.5">
          <Input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={120}
            placeholder="My Meeting"
          />
          {!showDescription ? (
            <button
              type="button"
              onClick={() => setShowDescription(true)}
              className="inline-flex items-center gap-1 text-[12px] font-medium text-[#0E72ED] hover:underline cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Description
            </button>
          ) : (
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              maxLength={1000}
              rows={2}
              placeholder="Add Description"
              className="w-full rounded-[8px] border border-[#CDD2D9] bg-white px-3 py-2 text-[13px] text-[#131619] placeholder:text-[#8A9099] focus:border-[#0E72ED] focus:outline-none focus:ring-2 focus:ring-[#0E72ED]/20"
            />
          )}
        </div>
      </div>

      {/* When */}
      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-[124px_1fr] sm:items-center">
        <label className="text-[13px] font-medium text-[#131619]">When</label>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="h-[38px] w-[150px] text-[13px]"
          />
          <select
            value={time12}
            onChange={(e) => setTime12(e.target.value)}
            aria-label="Start time"
            className="h-[38px] w-[96px] rounded-[8px] border border-[#CDD2D9] bg-white px-2.5 text-[13px] text-[#131619] focus:border-[#0E72ED] focus:outline-none"
          >
            {TIME_SLOTS_12H.map((slot) => (
              <option key={slot} value={slot}>
                {slot}
              </option>
            ))}
          </select>
          <select
            value={ampm}
            onChange={(e) => setAmpm(e.target.value as "AM" | "PM")}
            aria-label="AM or PM"
            className="h-[38px] w-[72px] rounded-[8px] border border-[#CDD2D9] bg-white px-2.5 text-[13px] text-[#131619] focus:border-[#0E72ED] focus:outline-none"
          >
            <option value="AM">AM</option>
            <option value="PM">PM</option>
          </select>
        </div>
      </div>

      {/* Duration */}
      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-[124px_1fr] sm:items-center">
        <label className="text-[13px] font-medium text-[#131619]">Duration</label>
        <div className="flex items-center gap-2 text-[13px] text-[#374151]">
          <select
            value={durationHours}
            onChange={(e) => setDurationHours(Number(e.target.value))}
            aria-label="Duration hours"
            className="h-[38px] w-[76px] rounded-[8px] border border-[#CDD2D9] bg-white px-2.5 text-[13px] text-[#131619] focus:border-[#0E72ED] focus:outline-none"
          >
            {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((h) => (
              <option key={h} value={h}>
                {h}
              </option>
            ))}
          </select>
          <span>hr</span>
          <select
            value={durationMinutes}
            onChange={(e) => setDurationMinutes(Number(e.target.value))}
            aria-label="Duration minutes"
            className="h-[38px] w-[76px] rounded-[8px] border border-[#CDD2D9] bg-white px-2.5 text-[13px] text-[#131619] focus:border-[#0E72ED] focus:outline-none"
          >
            {[0, 15, 30, 45].map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
          <span>min</span>
        </div>
      </div>

      {/* Time Zone */}
      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-[124px_1fr] sm:items-center">
        <label className="text-[13px] font-medium text-[#131619]">Time Zone</label>
        <select
          value={timezoneName}
          onChange={(e) => setTimezoneName(e.target.value)}
          aria-label="Time zone"
          className="h-[38px] w-full rounded-[8px] border border-[#CDD2D9] bg-white px-2.5 text-[13px] text-[#131619] focus:border-[#0E72ED] focus:outline-none"
        >
          {timezoneOptions.map((tz) => (
            <option key={tz} value={tz}>
              {tz}
            </option>
          ))}
        </select>
      </div>

      {/* Host Name */}
      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-[124px_1fr] sm:items-center">
        <label className="text-[13px] font-medium text-[#131619]">Host Name</label>
        <Input
          value={hostName}
          onChange={(e) => setHostName(e.target.value)}
          maxLength={60}
          placeholder="Your display name"
          className="h-[38px] text-[13px]"
        />
      </div>

      <div className="border-t border-[#E5E7EB]" />

      {/* Meeting ID */}
      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-[124px_1fr] sm:items-center">
        <span className="text-[13px] font-medium text-[#131619]">Meeting ID</span>
        <label className="flex items-center gap-2 text-[13px] text-[#131619]">
          <input
            type="radio"
            checked
            readOnly
            className="h-4 w-4 accent-[#0E72ED]"
          />
          <span>Generate Automatically</span>
        </label>
      </div>

      {/* Security */}
      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-[124px_1fr] sm:items-start">
        <span className="text-[13px] font-medium text-[#131619] sm:pt-0.5">Security</span>
        <div className="space-y-1">
          <label className="flex items-center gap-2 text-[13px] text-[#131619] cursor-pointer">
            <input
              type="checkbox"
              checked={waitingRoom}
              onChange={(e) => setWaitingRoom(e.target.checked)}
              className="h-4 w-4 rounded border-[#CDD2D9] accent-[#0E72ED]"
            />
            <span>Waiting Room</span>
          </label>
          <p className="pl-6 text-[11px] text-[#68687B]">
            Only users admitted by the host can join the meeting
          </p>
        </div>
      </div>

      {/* Video */}
      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-[124px_1fr] sm:items-center">
        <span className="text-[13px] font-medium text-[#131619]">Video</span>
        <div className="flex flex-wrap items-center gap-5 text-[13px] text-[#374151]">
          <div className="flex items-center gap-2">
            <span className="font-medium text-[#131619]">Participant</span>
            <label className="flex items-center gap-1 cursor-pointer">
              <input
                type="radio"
                name="participant-video"
                checked={allowVideo}
                onChange={() => setAllowVideo(true)}
                className="accent-[#0E72ED]"
              />
              on
            </label>
            <label className="flex items-center gap-1 cursor-pointer">
              <input
                type="radio"
                name="participant-video"
                checked={!allowVideo}
                onChange={() => setAllowVideo(false)}
                className="accent-[#0E72ED]"
              />
              off
            </label>
          </div>
        </div>
      </div>

      {/* Options (Expandable like Zoom) */}
      <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-[124px_1fr] sm:items-start">
        <span className="text-[13px] font-medium text-[#131619] sm:pt-0.5">Options</span>
        <div>
          <button
            type="button"
            onClick={() => setShowOptions((prev) => !prev)}
            className="inline-flex items-center gap-1 text-[13px] font-medium text-[#0E72ED] hover:underline cursor-pointer"
          >
            <span>{showOptions ? "Hide" : "Show"}</span>
            {showOptions ? (
              <ChevronUp className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </button>

          {showOptions && (
            <div className="mt-2.5 space-y-2 text-[13px] text-[#131619]">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowUnmute}
                  onChange={(e) => setAllowUnmute(e.target.checked)}
                  className="h-4 w-4 rounded border-[#CDD2D9] accent-[#0E72ED]"
                />
                <span>Allow participants to unmute themselves</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowScreenShare}
                  onChange={(e) => setAllowScreenShare(e.target.checked)}
                  className="h-4 w-4 rounded border-[#CDD2D9] accent-[#0E72ED]"
                />
                <span>Allow participants to share screen</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={allowRename}
                  onChange={(e) => setAllowRename(e.target.checked)}
                  className="h-4 w-4 rounded border-[#CDD2D9] accent-[#0E72ED]"
                />
                <span>Allow participants to rename themselves</span>
              </label>
              <div className="pt-1">
                <label className="mb-1 block text-[12px] text-[#68687B]">
                  Participants can chat with
                </label>
                <select
                  value={chatPermission}
                  onChange={(e) => setChatPermission(e.target.value as ChatPermission)}
                  className="h-[34px] w-full max-w-[260px] rounded-[8px] border border-[#CDD2D9] bg-white px-2.5 text-[12px] text-[#131619] focus:border-[#0E72ED] focus:outline-none"
                >
                  <option value="no_one">No one</option>
                  <option value="host_only">Host and co-hosts</option>
                  <option value="everyone">Everyone</option>
                  <option value="everyone_and_direct">Everyone and anyone directly</option>
                </select>
              </div>
            </div>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-[13px] text-[#991B1B]">
          {error}
        </div>
      )}

      <div className="flex justify-end gap-2.5 border-t border-[#E5E7EB] pt-4">
        <Button type="submit" disabled={submitting} className="min-w-[88px]">
          {submitting ? "Saving..." : "Save"}
        </Button>
        {onCancel && (
          <Button variant="secondary" onClick={onCancel} className="min-w-[88px]">
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}

export function ScheduleModal({
  open,
  initialDate,
  initialTime,
  onClose,
  onScheduled,
}: {
  open: boolean;
  initialDate?: string;
  initialTime?: string;
  onClose: () => void;
  onScheduled: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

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
        aria-label="Schedule Meeting"
        className="flex max-h-[90vh] w-full max-w-[600px] flex-col overflow-hidden rounded-[12px] border border-[#E5E7EB] bg-white shadow-[0_16px_48px_rgba(0,0,0,0.18)]"
      >
        <div className="flex h-[46px] shrink-0 items-center justify-between border-b border-[#E5E7EB] px-4">
          <div className="flex items-center gap-2">
            <span className="flex h-5 w-5 items-center justify-center rounded-[5px] bg-[#0E72ED] text-[10px] font-bold text-white">
              Z
            </span>
            <h2 className="text-[14px] font-semibold text-[#131619]">Schedule Meeting</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close schedule dialog"
            className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[#68687B] hover:bg-[#F2F4F7] hover:text-[#131619] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="overflow-y-auto px-6 py-5">
          <ScheduleForm
            initialDate={initialDate}
            initialTime={initialTime}
            onSuccess={onScheduled}
            onCancel={onClose}
          />
        </div>
      </div>
    </div>
  );
}
