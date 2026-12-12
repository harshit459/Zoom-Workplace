"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Check, ChevronRight, Copy, Link2, Plus, X } from "lucide-react";
import {
  ApiClientError,
  cancelScheduledMeeting,
  createInstantMeeting,
  deleteEndedMeeting,
  listMeetings,
} from "@/lib/api";
import { formatMeetingCode } from "@/lib/formatters";
import { getHostSecret, getStoredDisplayName, setHostSecret } from "@/lib/storage";
import type { MeetingSummary } from "@/types/meeting";
import { AppShell } from "@/components/layout/AppShell";
import { ActionGrid } from "@/components/dashboard/ActionGrid";
import { LiveClockCard } from "@/components/dashboard/LiveClockCard";
import { MeetingList } from "@/components/dashboard/MeetingList";
import { JoinModal } from "@/components/dashboard/JoinModal";
import { ScheduleModal } from "@/components/dashboard/ScheduleModal";
import { ShareScreenModal } from "@/components/dashboard/ShareScreenModal";

export default function HomePage() {
  const router = useRouter();
  const [upcoming, setUpcoming] = useState<MeetingSummary[]>([]);
  const [recent, setRecent] = useState<MeetingSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [creatingInstant, setCreatingInstant] = useState(false);
  const [instantError, setInstantError] = useState<string | null>(null);
  const [instantMeeting, setInstantMeeting] = useState<MeetingSummary | null>(null);
  const [copiedType, setCopiedType] = useState<"id" | "invite" | null>(null);

  const [joinOpen, setJoinOpen] = useState(false);
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);

  const fetchMeetings = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await listMeetings("all", 20);
      setUpcoming(data.upcoming);
      setRecent(data.recent);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Unable to connect to the meeting server."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchMeetings();
  }, [fetchMeetings]);

  const handleNewMeeting = async () => {
    setCreatingInstant(true);
    setInstantError(null);
    try {
      const hostName = getStoredDisplayName();
      const res = await createInstantMeeting({
        host_display_name: hostName,
        title: "Zoom Meeting",
      });
      setHostSecret(res.meeting.meeting_code, res.host_secret);
      setInstantMeeting(res.meeting);
      fetchMeetings();
    } catch (err) {
      setInstantError(
        err instanceof ApiClientError
          ? err.message
          : "Unable to create instant meeting."
      );
    } finally {
      setCreatingInstant(false);
    }
  };

  const handleCancelMeeting = async (meetingCode: string) => {
    await cancelScheduledMeeting(meetingCode, getHostSecret(meetingCode));
    await fetchMeetings();
  };

  const handleDeleteMeeting = async (meetingCode: string) => {
    await deleteEndedMeeting(meetingCode, getHostSecret(meetingCode));
    await fetchMeetings();
  };

  const copyText = async (text: string, type: "id" | "invite") => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedType(type);
      setTimeout(() => setCopiedType(null), 2000);
    } catch {
      // Ignore clipboard failure
    }
  };

  const inviteUrl = instantMeeting
    ? typeof window !== "undefined"
      ? `${window.location.origin}/join/${instantMeeting.invite_token}`
      : instantMeeting.invite_url
    : "";

  const todayLabel = new Date().toLocaleDateString([], {
    month: "short",
    day: "numeric",
  });

  return (
    <AppShell>
      <div className="mx-auto max-w-[540px] px-4 py-8 md:py-10">
        {instantError && (
          <div className="mb-6 rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-[13px] text-[#991B1B]">
            {instantError}
          </div>
        )}

        {/* Centered Live Clock & Date */}
        <div className="mb-6">
          <LiveClockCard />
        </div>

        {/* Centered Horizontal Action Row */}
        <div className="mb-7">
          <ActionGrid
            onNewMeeting={handleNewMeeting}
            onJoin={() => setJoinOpen(true)}
            onSchedule={() => setScheduleOpen(true)}
            onShareScreen={() => setShareOpen(true)}
            creatingInstant={creatingInstant}
          />
        </div>

        {/* Centered Zoom Workplace Calendar / Meetings Card */}
        <div className="overflow-hidden rounded-[12px] border border-[#E5E7EB] bg-white shadow-[0_1px_4px_rgba(0,0,0,0.03)]">
          <div className="flex h-[44px] items-center justify-between border-b border-[#E5E7EB] bg-[#F7F8FA] px-3.5">
            <button
              type="button"
              onClick={() => setScheduleOpen(true)}
              aria-label="Schedule a meeting"
              className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[#68687B] transition-colors hover:bg-[#E5E7EB] hover:text-[#131619] cursor-pointer"
            >
              <Plus className="h-4 w-4" />
            </button>
            <span className="text-[13px] font-semibold text-[#131619]">
              Today, {todayLabel}
            </span>
            <span className="h-7 w-7" aria-hidden="true" />
          </div>

          <MeetingList
            upcoming={upcoming}
            recent={recent}
            loading={loading}
            error={error}
            onRetry={fetchMeetings}
            onScheduleClick={() => setScheduleOpen(true)}
            onCancelMeeting={handleCancelMeeting}
            onDeleteMeeting={handleDeleteMeeting}
          />

          <div className="border-t border-[#E5E7EB] px-4 py-2.5">
            <Link
              href="/meetings"
              className="inline-flex items-center gap-1 text-[12px] font-medium text-[#68687B] transition-colors hover:text-[#131619]"
            >
              <span>View all meetings</span>
              <ChevronRight className="h-3.5 w-3.5" />
            </Link>
          </div>
        </div>
      </div>

      {/* Zoom Meeting Ready Window Dialog */}
      {instantMeeting && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setInstantMeeting(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Zoom Meeting Ready"
            className="w-full max-w-[448px] overflow-hidden rounded-[12px] border border-[#E5E7EB] bg-white shadow-[0_16px_48px_rgba(0,0,0,0.18)]"
          >
            {/* Zoom Workplace Window Header */}
            <div className="flex h-[44px] items-center justify-between border-b border-[#E5E7EB] px-4">
              <div className="flex items-center gap-2">
                <span className="flex h-5 w-5 items-center justify-center rounded-[5px] bg-[#0E72ED] text-[10px] font-bold text-white">
                  Z
                </span>
                <span className="text-[13px] font-normal text-[#68687B]">Zoom Workplace</span>
              </div>
              <button
                type="button"
                onClick={() => setInstantMeeting(null)}
                aria-label="Close dialog"
                className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[#68687B] transition-colors hover:bg-[#F2F4F7] hover:text-[#131619] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Body */}
            <div className="px-6 py-5 space-y-4">
              <div>
                <h2 className="text-[20px] font-bold tracking-tight text-[#131619]">
                  {instantMeeting.title}
                </h2>
                <p className="mt-0.5 text-[13px] text-[#68687B]">
                  Your meeting is ready. Share the ID or invite link to add others.
                </p>
              </div>

              <div className="space-y-3">
                <div>
                  <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#68687B]">
                    Meeting ID
                  </span>
                  <div className="flex items-center gap-2">
                    <div className="flex h-[40px] flex-1 items-center rounded-[8px] border border-[#D1D5DB] bg-[#F7F8FA] px-3 text-[14px] font-semibold tabular-nums text-[#131619]">
                      {formatMeetingCode(instantMeeting.meeting_code)}
                    </div>
                    <button
                      type="button"
                      onClick={() => copyText(instantMeeting.meeting_code, "id")}
                      className="inline-flex h-[40px] shrink-0 items-center gap-1.5 rounded-[8px] border border-[#CDD2D9] bg-white px-3 text-[12px] font-medium text-[#131619] transition-colors hover:bg-[#F2F4F7] cursor-pointer"
                    >
                      {copiedType === "id" ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-[#23B559]" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5 text-[#68687B]" />
                          Copy ID
                        </>
                      )}
                    </button>
                  </div>
                </div>

                <div>
                  <span className="mb-1 block text-[11px] font-semibold uppercase tracking-wider text-[#68687B]">
                    Invitation Link
                  </span>
                  <div className="flex items-center gap-2">
                    <div className="flex h-[40px] min-w-0 flex-1 items-center gap-2 rounded-[8px] border border-[#D1D5DB] bg-[#F7F8FA] px-3 text-[12px] text-[#374151]">
                      <Link2 className="h-3.5 w-3.5 shrink-0 text-[#0E72ED]" />
                      <span className="truncate">{inviteUrl}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => copyText(inviteUrl, "invite")}
                      className="inline-flex h-[40px] shrink-0 items-center gap-1.5 rounded-[8px] border border-[#CDD2D9] bg-white px-3 text-[12px] font-medium text-[#131619] transition-colors hover:bg-[#F2F4F7] cursor-pointer"
                    >
                      {copiedType === "invite" ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-[#23B559]" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5 text-[#68687B]" />
                          Copy Link
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            </div>

            {/* Footer */}
            <div className="flex items-center justify-end gap-2.5 border-t border-[#E5E7EB] bg-[#F7F8FA] px-6 py-3.5">
              <button
                type="button"
                onClick={() => setInstantMeeting(null)}
                className="h-[38px] rounded-[8px] border border-[#CDD2D9] bg-white px-4 text-[13px] font-medium text-[#131619] transition-colors hover:bg-[#F2F4F7] cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => {
                  const code = instantMeeting.meeting_code;
                  setInstantMeeting(null);
                  router.push(`/join/${code}?intent=host`);
                }}
                className="inline-flex h-[38px] items-center gap-1.5 rounded-[8px] bg-[#0E72ED] px-5 text-[13px] font-semibold text-white transition-colors hover:bg-[#0B5ED7] cursor-pointer"
              >
                <span>Start Meeting</span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      <JoinModal open={joinOpen} onClose={() => setJoinOpen(false)} />
      <ScheduleModal
        open={scheduleOpen}
        onClose={() => setScheduleOpen(false)}
        onScheduled={fetchMeetings}
      />
      <ShareScreenModal open={shareOpen} onClose={() => setShareOpen(false)} />
    </AppShell>
  );
}
