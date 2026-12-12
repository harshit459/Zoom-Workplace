"use client";

import { useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import { ApiClientError, scheduleMeeting } from "@/lib/api";
import { formatLocalDateTime, formatMeetingCode } from "@/lib/formatters";
import { getStoredDisplayName, setHostSecret, setStoredDisplayName } from "@/lib/storage";
import type { MeetingSummary } from "@/types/meeting";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";

interface ScheduleFormProps {
  onSuccess?: (meeting: MeetingSummary) => void;
  onCancel?: () => void;
}

function defaultDateAndTime(): { date: string; time: string } {
  const future = new Date(Date.now() + 60 * 60_000);
  const year = future.getFullYear();
  const month = String(future.getMonth() + 1).padStart(2, "0");
  const day = String(future.getDate()).padStart(2, "0");
  const hours = String(future.getHours()).padStart(2, "0");
  const mins = future.getMinutes() < 30 ? "00" : "30";
  return { date: `${year}-${month}-${day}`, time: `${hours}:${mins}` };
}

export function ScheduleForm({ onSuccess, onCancel }: ScheduleFormProps) {
  const [title, setTitle] = useState("Team Meeting");
  const [description, setDescription] = useState("");
  const [hostName, setHostName] = useState("Guest");
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [duration, setDuration] = useState(30);
  const [timezoneName, setTimezoneName] = useState("UTC");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdMeeting, setCreatedMeeting] = useState<MeetingSummary | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    const stored = getStoredDisplayName();
    setHostName(stored);
    setTitle(`${stored}'s Meeting`);
    const def = defaultDateAndTime();
    setDate(def.date);
    setTime(def.time);
    try {
      setTimezoneName(Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");
    } catch {
      setTimezoneName("UTC");
    }
  }, []);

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
    if (!date || !time) {
      setError("Please select a valid date and start time.");
      return;
    }

    const localDate = new Date(`${date}T${time}:00`);
    if (Number.isNaN(localDate.getTime())) {
      setError("Invalid date or time.");
      return;
    }
    if (localDate.getTime() < Date.now() - 60_000) {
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
        scheduled_start_at: localDate.toISOString(),
        duration_minutes: duration,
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
        <div className="rounded-[12px] border border-[#D1FAE5] bg-[#ECFDF5] p-4">
          <p className="text-[14px] font-semibold text-[#065F46]">Meeting Scheduled</p>
          <p className="mt-1 text-[13px] text-[#047857]">{createdMeeting.title}</p>
        </div>

        <div className="space-y-2 rounded-[12px] border border-[#E5E7EB] bg-[#F7F8FA] p-4 text-[13px]">
          <div className="flex justify-between">
            <span className="text-[#68687B]">Time</span>
            <span className="font-medium text-[#131619]">
              {formatLocalDateTime(createdMeeting.scheduled_start_at)} ({createdMeeting.duration_minutes} min)
            </span>
          </div>
          <div className="flex justify-between">
            <span className="text-[#68687B]">Meeting ID</span>
            <span className="tabular-nums font-semibold text-[#131619]">
              {formatMeetingCode(createdMeeting.meeting_code)}
            </span>
          </div>
          <div className="pt-1">
            <span className="block text-[#68687B]">Invitation Link</span>
            <span className="mt-0.5 block break-all text-[12px] text-[#0E71EB]">{inviteUrl}</span>
          </div>
        </div>

        <div className="flex justify-end gap-2.5">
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
      <div>
        <label className="mb-1.5 block text-[13px] font-medium text-[#131619]">Topic</label>
        <Input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          maxLength={120}
          placeholder="Enter meeting topic"
        />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1.5 block text-[13px] font-medium text-[#131619]">Date</label>
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div>
          <label className="mb-1.5 block text-[13px] font-medium text-[#131619]">Start Time</label>
          <Input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div>
          <label className="mb-1.5 block text-[13px] font-medium text-[#131619]">Duration</label>
          <select
            value={duration}
            onChange={(e) => setDuration(Number(e.target.value))}
            className="h-[40px] w-full rounded-[12px] border border-[#CDD2D9] bg-white px-3 text-[15px] text-[#131619] focus:border-[#0E71EB] focus:outline-none focus:ring-2 focus:ring-[#0E71EB]/20"
          >
            <option value={15}>15 minutes</option>
            <option value={30}>30 minutes</option>
            <option value={45}>45 minutes</option>
            <option value={60}>1 hour</option>
            <option value={90}>1 hour 30 min</option>
            <option value={120}>2 hours</option>
          </select>
        </div>
        <div>
          <label className="mb-1.5 block text-[13px] font-medium text-[#131619]">Host Name</label>
          <Input
            value={hostName}
            onChange={(e) => setHostName(e.target.value)}
            maxLength={60}
            placeholder="Your display name"
          />
        </div>
      </div>

      <div className="text-[12px] text-[#68687B]">
        Time Zone: <span className="font-medium text-[#131619]">{timezoneName}</span> (saved in UTC)
      </div>

      <div>
        <label className="mb-1.5 block text-[13px] font-medium text-[#131619]">
          Description <span className="font-normal text-[#68687B]">(optional)</span>
        </label>
        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          maxLength={1000}
          rows={3}
          placeholder="Add meeting agenda or notes"
          className="w-full rounded-[12px] border border-[#CDD2D9] bg-white px-3.5 py-2.5 text-[14px] text-[#131619] placeholder:text-[#8A9099] focus:border-[#0E71EB] focus:outline-none focus:ring-2 focus:ring-[#0E71EB]/20"
        />
      </div>

      {error && (
        <div className="rounded-[10px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-[13px] text-[#991B1B]">
          {error}
        </div>
      )}

      <div className="flex justify-end gap-2.5 pt-2">
        {onCancel && (
          <Button variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
        )}
        <Button type="submit" disabled={submitting}>
          {submitting ? "Saving..." : "Save"}
        </Button>
      </div>
    </form>
  );
}

export function ScheduleModal({
  open,
  onClose,
  onScheduled,
}: {
  open: boolean;
  onClose: () => void;
  onScheduled: () => void;
}) {
  return (
    <Dialog open={open} onClose={onClose} title="Schedule Meeting" maxWidthClass="max-w-[500px]">
      <ScheduleForm onSuccess={onScheduled} onCancel={onClose} />
    </Dialog>
  );
}
