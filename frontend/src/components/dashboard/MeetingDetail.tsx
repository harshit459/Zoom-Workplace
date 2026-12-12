"use client";

import { useState } from "react";
import Link from "next/link";
import { Calendar, Check, Clock, Copy, Trash2, User } from "lucide-react";
import type { MeetingSummary } from "@/types/meeting";
import { formatLocalDateTime, formatMeetingCode, formatTimeRange } from "@/lib/formatters";
import { hasHostSecret } from "@/lib/storage";
import { StatusBadge } from "@/components/ui/Badge";
import { Button, buttonClassNames } from "@/components/ui/Button";

interface MeetingDetailProps {
  meeting: MeetingSummary | null;
  onCancelMeeting: (meetingCode: string) => Promise<void>;
  onDeleteMeeting?: (meetingCode: string) => Promise<void>;
}

export function MeetingDetail({
  meeting,
  onCancelMeeting,
  onDeleteMeeting,
}: MeetingDetailProps) {
  const [copiedKey, setCopiedKey] = useState<"id" | "invite" | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  if (!meeting) {
    return (
      <div className="flex h-full min-h-[340px] flex-col items-center justify-center rounded-[12px] border border-[#E5E7EB] bg-[#F7F8FA] p-8 text-center">
        <Calendar className="h-10 w-10 text-[#8A9099]" />
        <p className="mt-3 text-[15px] font-medium text-[#131619]">Select a meeting</p>
        <p className="mt-1 text-[13px] text-[#68687B]">
          Choose a meeting from the list to inspect details, copy invitations, or start.
        </p>
      </div>
    );
  }

  const isHost = hasHostSecret(meeting.meeting_code);
  const isTerminal =
    meeting.status === "ended" ||
    meeting.status === "expired" ||
    meeting.status === "cancelled";
  const canStart = meeting.status === "scheduled" && isHost;
  const canJoin = !isTerminal && (meeting.status === "active" || canStart);

  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const inviteUrl = origin ? `${origin}/join/${meeting.invite_token}` : meeting.invite_url;

  const copyValue = async (val: string, key: "id" | "invite") => {
    try {
      await navigator.clipboard.writeText(val);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2000);
    } catch {
      // Ignore
    }
  };

  const handleConfirmCancel = async () => {
    setCancelling(true);
    try {
      await onCancelMeeting(meeting.meeting_code);
      setConfirmCancel(false);
    } finally {
      setCancelling(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!onDeleteMeeting) return;
    setDeleting(true);
    try {
      await onDeleteMeeting(meeting.meeting_code);
      setConfirmDelete(false);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="rounded-[12px] border border-[#E5E7EB] bg-white p-6">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#E5E7EB] pb-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h2 className="text-[20px] font-semibold text-[#131619]">{meeting.title}</h2>
            <StatusBadge status={meeting.status} />
          </div>
          <p className="mt-1 text-[13px] text-[#68687B]">
            {meeting.meeting_type === "scheduled" ? "Scheduled Meeting" : "Instant Meeting"}
            {isHost ? " • You are Host" : ""}
          </p>
        </div>

        <div className="flex items-center gap-2">
          {canJoin && (
            <Link
              href={
                canStart
                  ? `/join/${meeting.meeting_code}?intent=host`
                  : `/join/${meeting.meeting_code}`
              }
              className={buttonClassNames({ variant: "primary" })}
            >
              {canStart ? "Start" : "Join"}
            </Link>
          )}
          {canStart && !confirmCancel && (
            <Button
              variant="outline"
              onClick={() => setConfirmCancel(true)}
              className="text-[#E02828] hover:bg-[#FEF2F2] hover:text-[#E02828]"
            >
              <Trash2 className="h-4 w-4" />
              Cancel Meeting
            </Button>
          )}
          {isTerminal && onDeleteMeeting && !confirmDelete && (
            <Button
              variant="outline"
              onClick={() => setConfirmDelete(true)}
              className="text-[#E02828] hover:bg-[#FEF2F2] hover:text-[#E02828]"
            >
              <Trash2 className="h-4 w-4" />
              Delete
            </Button>
          )}
        </div>
      </div>

      {confirmDelete && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-[#FECACA] bg-[#FEF2F2] p-3.5 text-[13px]">
          <span className="font-medium text-[#991B1B]">
            Permanently delete this meeting from your history?
          </span>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => setConfirmDelete(false)}>
              Keep
            </Button>
            <Button
              size="sm"
              variant="danger"
              disabled={deleting}
              onClick={handleConfirmDelete}
            >
              {deleting ? "Deleting..." : "Confirm Delete"}
            </Button>
          </div>
        </div>
      )}

      {confirmCancel && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-[#FECACA] bg-[#FEF2F2] p-3.5 text-[13px]">
          <span className="font-medium text-[#991B1B]">
            Cancel this scheduled meeting? Participants will no longer be able to join.
          </span>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => setConfirmCancel(false)}>
              Keep
            </Button>
            <Button
              size="sm"
              variant="danger"
              disabled={cancelling}
              onClick={handleConfirmCancel}
            >
              {cancelling ? "Cancelling..." : "Confirm Cancel"}
            </Button>
          </div>
        </div>
      )}

      <div className="mt-5 space-y-4 text-[14px]">
        <div className="flex items-center gap-3 text-[#131619]">
          <Clock className="h-4 w-4 text-[#68687B]" />
          <span>
            {meeting.meeting_type === "scheduled"
              ? `${formatLocalDateTime(meeting.scheduled_start_at)} (${formatTimeRange(
                  meeting.scheduled_start_at,
                  meeting.duration_minutes
                )})`
              : `Created ${formatLocalDateTime(meeting.created_at)}`}
          </span>
        </div>

        <div className="flex items-center gap-3 text-[#131619]">
          <User className="h-4 w-4 text-[#68687B]" />
          <span>Host: {meeting.host_display_name}</span>
        </div>

        {meeting.description && (
          <div className="rounded-[10px] border border-[#E5E7EB] bg-[#F7F8FA] p-3.5 text-[13px] text-[#131619]">
            <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#68687B]">
              Description
            </span>
            {meeting.description}
          </div>
        )}

        {isTerminal ? (
          <div className="rounded-[10px] border border-[#E5E7EB] bg-[#F7F8FA] p-4 text-[13px] text-[#68687B]">
            This meeting has <span className="font-medium text-[#131619]">{meeting.status}</span>.
            Invitation links and join actions are disabled for terminal meetings.
          </div>
        ) : (
          <div className="rounded-[10px] border border-[#E5E7EB] bg-[#F7F8FA] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="block text-[12px] text-[#68687B]">Meeting ID</span>
                <span className="tabular-nums text-[15px] font-semibold text-[#131619]">
                  {formatMeetingCode(meeting.meeting_code)}
                </span>
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() => copyValue(meeting.meeting_code, "id")}
              >
                {copiedKey === "id" ? (
                  <Check className="h-3.5 w-3.5 text-[#23B559]" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                {copiedKey === "id" ? "Copied" : "Copy ID"}
              </Button>
            </div>

            <div className="border-t border-[#E5E7EB] pt-3 flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 flex-1">
                <span className="block text-[12px] text-[#68687B]">Invitation Link</span>
                <span className="block truncate text-[13px] text-[#0E71EB]">{inviteUrl}</span>
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() => copyValue(inviteUrl, "invite")}
              >
                {copiedKey === "invite" ? (
                  <Check className="h-3.5 w-3.5 text-[#23B559]" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                {copiedKey === "invite" ? "Copied" : "Copy Invitation"}
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
