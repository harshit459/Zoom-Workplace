"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, ArrowRight } from "lucide-react";
import {
  ApiClientError,
  cancelScheduledMeeting,
  createInstantMeeting,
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
import { Dialog } from "@/components/ui/Dialog";
import { Button } from "@/components/ui/Button";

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
        title: "Instant Meeting",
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

  return (
    <AppShell>
      <div className="mx-auto max-w-[1160px] px-4 py-8 md:px-8 md:py-12">
        {instantError && (
          <div className="mb-6 rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-[13px] text-[#991B1B]">
            {instantError}
          </div>
        )}

        <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-12 lg:gap-10">
          {/* Left Column: 2x2 Zoom Workplace Action Tiles */}
          <div className="flex flex-col items-center justify-center rounded-[12px] py-6 lg:col-span-5 lg:py-16">
            <ActionGrid
              onNewMeeting={handleNewMeeting}
              onJoin={() => setJoinOpen(true)}
              onSchedule={() => setScheduleOpen(true)}
              onShareScreen={() => setShareOpen(true)}
              creatingInstant={creatingInstant}
            />
          </div>

          {/* Right Column: Live Clock + Upcoming & Recent Meetings */}
          <div className="overflow-hidden rounded-[12px] border border-[#E5E7EB] bg-white shadow-[0_2px_8px_rgba(0,0,0,0.03)] lg:col-span-7">
            <LiveClockCard />
            <MeetingList
              upcoming={upcoming}
              recent={recent}
              loading={loading}
              error={error}
              onRetry={fetchMeetings}
              onScheduleClick={() => setScheduleOpen(true)}
              onCancelMeeting={handleCancelMeeting}
            />
          </div>
        </div>
      </div>

      {/* Instant Meeting Created Dialog */}
      <Dialog
        open={instantMeeting !== null}
        onClose={() => setInstantMeeting(null)}
        title="Instant Meeting Ready"
        maxWidthClass="max-w-[440px]"
      >
        {instantMeeting && (
          <div className="space-y-4">
            <div className="rounded-[12px] border border-[#E5E7EB] bg-[#F7F8FA] p-4 space-y-2.5 text-[13px]">
              <div className="flex items-center justify-between">
                <span className="text-[#68687B]">Meeting Title</span>
                <span className="font-semibold text-[#131619]">{instantMeeting.title}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#68687B]">Meeting ID</span>
                <span className="tabular-nums font-semibold text-[#131619]">
                  {formatMeetingCode(instantMeeting.meeting_code)}
                </span>
              </div>
              <div>
                <span className="block text-[#68687B]">Invitation Link</span>
                <span className="mt-0.5 block break-all text-[12px] text-[#0E71EB]">
                  {inviteUrl}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => copyText(instantMeeting.meeting_code, "id")}
              >
                {copiedType === "id" ? (
                  <Check className="h-3.5 w-3.5 text-[#23B559]" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                {copiedType === "id" ? "ID Copied" : "Copy ID"}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => copyText(inviteUrl, "invite")}
              >
                {copiedType === "invite" ? (
                  <Check className="h-3.5 w-3.5 text-[#23B559]" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                {copiedType === "invite" ? "Link Copied" : "Copy Invitation"}
              </Button>
            </div>

            <div className="flex justify-end gap-2.5 pt-2">
              <Button variant="secondary" onClick={() => setInstantMeeting(null)}>
                Close
              </Button>
              <Button
                onClick={() => {
                  const code = instantMeeting.meeting_code;
                  setInstantMeeting(null);
                  router.push(`/join/${code}?intent=host`);
                }}
              >
                Continue to Pre-Join
                <ArrowRight className="h-4 w-4" />
              </Button>
            </div>
          </div>
        )}
      </Dialog>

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
