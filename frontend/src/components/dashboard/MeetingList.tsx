"use client";

import { useState } from "react";
import Link from "next/link";
import { Calendar, Check, Copy, RefreshCw, Trash2 } from "lucide-react";
import type { MeetingSummary } from "@/types/meeting";
import { formatLocalDateTime, formatMeetingCode, formatTimeRange } from "@/lib/formatters";
import { hasHostSecret } from "@/lib/storage";
import { StatusBadge } from "@/components/ui/Badge";
import { Button, buttonClassNames } from "@/components/ui/Button";

interface MeetingListProps {
  upcoming: MeetingSummary[];
  recent: MeetingSummary[];
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  onScheduleClick: () => void;
  onCancelMeeting: (meetingCode: string) => Promise<void>;
  onDeleteMeeting?: (meetingCode: string) => Promise<void>;
}

export function MeetingList({
  upcoming,
  recent,
  loading,
  error,
  onRetry,
  onScheduleClick,
  onCancelMeeting,
  onDeleteMeeting,
}: MeetingListProps) {
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [cancellingCode, setCancellingCode] = useState<string | null>(null);
  const [deletingCode, setDeletingCode] = useState<string | null>(null);

  const handleCopyInvite = async (meeting: MeetingSummary) => {
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    const link = origin ? `${origin}/join/${meeting.invite_token}` : meeting.invite_url;
    try {
      await navigator.clipboard.writeText(link);
      setCopiedId(meeting.id);
      setTimeout(() => setCopiedId((prev) => (prev === meeting.id ? null : prev)), 2000);
    } catch {
      // Clipboard fallback ignored
    }
  };

  const handleCancel = async (code: string) => {
    setCancellingCode(code);
    try {
      await onCancelMeeting(code);
    } finally {
      setCancellingCode(null);
    }
  };

  const handleDelete = async (code: string) => {
    if (!onDeleteMeeting) return;
    setDeletingCode(code);
    try {
      await onDeleteMeeting(code);
    } finally {
      setDeletingCode(null);
    }
  };

  if (loading) {
    return (
      <div className="space-y-3 p-5" aria-label="Loading meetings">
        {[1, 2, 3].map((i) => (
          <div
            key={i}
            className="h-[74px] animate-pulse rounded-[10px] border border-[#E5E7EB] bg-[#F7F8FA]"
          />
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-5">
        <div className="rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] p-4 text-[13px] text-[#991B1B]">
          <p className="font-medium">Unable to load meetings</p>
          <p className="mt-1 text-[#B91C1C]">{error}</p>
          <Button size="sm" variant="outline" onClick={onRetry} className="mt-3">
            <RefreshCw className="h-3.5 w-3.5" />
            Retry
          </Button>
        </div>
      </div>
    );
  }

  const isEmpty = upcoming.length === 0 && recent.length === 0;
  if (isEmpty) {
    return (
      <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-[#F2F4F7] text-[#68687B]">
          <Calendar className="h-6 w-6" />
        </span>
        <p className="mt-3 text-[15px] font-medium text-[#131619]">No upcoming meetings</p>
        <p className="mt-1 text-[13px] text-[#68687B]">
          Start an instant meeting or schedule one for later.
        </p>
        <Button size="sm" variant="secondary" onClick={onScheduleClick} className="mt-4">
          Schedule a meeting
        </Button>
      </div>
    );
  }

  const renderRow = (meeting: MeetingSummary) => {
    const isHost = hasHostSecret(meeting.meeting_code);
    const isTerminal =
      meeting.status === "ended" ||
      meeting.status === "expired" ||
      meeting.status === "cancelled";
    const canStart = meeting.status === "scheduled" && isHost;
    const canJoin = !isTerminal && (meeting.status === "active" || canStart);

    return (
      <div
        key={meeting.id}
        className="flex flex-col justify-between gap-3 rounded-[10px] border border-[#E5E7EB] bg-white p-3.5 transition-colors hover:bg-[#F7F8FA] sm:flex-row sm:items-center"
      >
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-[14px] font-semibold text-[#131619]">
              {meeting.title}
            </span>
            <StatusBadge status={meeting.status} />
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[12px] text-[#68687B]">
            <span>
              {meeting.meeting_type === "scheduled"
                ? `${formatLocalDateTime(meeting.scheduled_start_at)} (${formatTimeRange(
                    meeting.scheduled_start_at,
                    meeting.duration_minutes
                  )})`
                : `Instant • ${formatLocalDateTime(meeting.created_at)}`}
            </span>
            {!isTerminal && (
              <span className="tabular-nums font-medium">
                ID: {formatMeetingCode(meeting.meeting_code)}
              </span>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {canJoin && (
            <Link
              href={
                canStart
                  ? `/join/${meeting.meeting_code}?intent=host`
                  : `/join/${meeting.meeting_code}`
              }
              className={buttonClassNames({ size: "sm", variant: "primary" })}
            >
              {canStart ? "Start" : "Join"}
            </Link>
          )}
          {!isTerminal && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => handleCopyInvite(meeting)}
              title="Copy invitation link"
            >
              {copiedId === meeting.id ? (
                <>
                  <Check className="h-3.5 w-3.5 text-[#23B559]" />
                  Copied
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  Copy
                </>
              )}
            </Button>
          )}
          {canStart && (
            <Button
              size="sm"
              variant="ghost"
              disabled={cancellingCode === meeting.meeting_code}
              onClick={() => handleCancel(meeting.meeting_code)}
              title="Cancel scheduled meeting"
              className="text-[#E02828] hover:bg-[#FEF2F2] hover:text-[#E02828]"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          )}
          {isTerminal && onDeleteMeeting && (
            <Button
              size="sm"
              variant="ghost"
              disabled={deletingCode === meeting.meeting_code}
              onClick={() => void handleDelete(meeting.meeting_code)}
              title="Delete meeting from history"
              aria-label={`Delete ${meeting.title}`}
              className="text-[#68687B] hover:bg-[#FEF2F2] hover:text-[#E02828]"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </Button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="max-h-[430px] space-y-5 overflow-y-auto p-5">
      {upcoming.length > 0 && (
        <section>
          <h3 className="mb-2.5 text-[12px] font-semibold uppercase tracking-wider text-[#68687B]">
            Upcoming ({upcoming.length})
          </h3>
          <div className="space-y-2.5">{upcoming.map(renderRow)}</div>
        </section>
      )}

      {recent.length > 0 && (
        <section>
          <h3 className="mb-2.5 text-[12px] font-semibold uppercase tracking-wider text-[#68687B]">
            Recent ({recent.length})
          </h3>
          <div className="space-y-2.5">{recent.slice(0, 8).map(renderRow)}</div>
        </section>
      )}
    </div>
  );
}
