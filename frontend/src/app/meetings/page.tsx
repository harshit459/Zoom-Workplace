"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { CalendarPlus, RefreshCw, Search } from "lucide-react";
import { clsx } from "clsx";
import {
  ApiClientError,
  cancelScheduledMeeting,
  deleteEndedMeeting,
  listMeetings,
} from "@/lib/api";
import { formatLocalDateTime, formatMeetingCode } from "@/lib/formatters";
import { getHostSecret } from "@/lib/storage";
import { useAuth } from "@/contexts/AuthContext";
import type { MeetingSummary } from "@/types/meeting";
import { AppShell } from "@/components/layout/AppShell";
import { MeetingDetail } from "@/components/dashboard/MeetingDetail";
import { StatusBadge } from "@/components/ui/Badge";
import { Button, buttonClassNames } from "@/components/ui/Button";

export default function MeetingsPage() {
  const [tab, setTab] = useState<"upcoming" | "recent">("upcoming");
  const [upcoming, setUpcoming] = useState<MeetingSummary[]>([]);
  const [recent, setRecent] = useState<MeetingSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const { user, loading: authLoading, authVersion } = useAuth();

  const fetchAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await listMeetings("all", 50);
      setUpcoming(data.upcoming);
      setRecent(data.recent);
      setSelectedId((prev) => {
        if (prev && [...data.upcoming, ...data.recent].some((m) => m.id === prev)) {
          return prev;
        }
        return data.upcoming[0]?.id ?? data.recent[0]?.id ?? null;
      });
    } catch (err) {
      setError(
        err instanceof ApiClientError ? err.message : "Unable to load meetings."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const q = new URLSearchParams(window.location.search).get("q");
    if (q) setSearchQuery(q);
  }, []);

  useEffect(() => {
    if (authLoading) return;
    void fetchAll();
  }, [fetchAll, authLoading, user?.id, authVersion]);

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filterByQuery = (list: MeetingSummary[]) => {
    if (!normalizedQuery) return list;
    return list.filter((m) => {
      const isTerminal =
        m.status === "ended" || m.status === "expired" || m.status === "cancelled";
      return (
        m.title.toLowerCase().includes(normalizedQuery) ||
        m.host_display_name.toLowerCase().includes(normalizedQuery) ||
        (!isTerminal && m.meeting_code.includes(normalizedQuery.replace(/\s+/g, "")))
      );
    });
  };
  const filteredUpcoming = filterByQuery(upcoming);
  const filteredRecent = filterByQuery(recent);
  const activeList = tab === "upcoming" ? filteredUpcoming : filteredRecent;
  const selectedMeeting =
    [...filteredUpcoming, ...filteredRecent].find((m) => m.id === selectedId) ??
    activeList[0] ??
    null;

  const handleCancel = async (meetingCode: string) => {
    await cancelScheduledMeeting(meetingCode, getHostSecret(meetingCode));
    setTab("recent");
    await fetchAll();
  };

  const handleDelete = async (meetingCode: string) => {
    await deleteEndedMeeting(meetingCode, getHostSecret(meetingCode));
    setSelectedId(null);
    await fetchAll();
  };

  return (
    <AppShell>
      <div className="mx-auto max-w-[1160px] px-4 py-6 md:px-8 md:py-8">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-[22px] font-semibold text-[#131619]">Meetings</h1>
            <p className="text-[13px] text-[#68687B]">
              Manage your upcoming scheduled meetings and recent sessions.
            </p>
          </div>
          <Link
            href="/schedule"
            className={buttonClassNames({ size: "sm", variant: "primary" })}
          >
            <CalendarPlus className="h-4 w-4" />
            Schedule Meeting
          </Link>
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left Pane: Master List */}
          <div className="rounded-[12px] border border-[#E5E7EB] bg-[#F7F8FA] p-3 lg:col-span-5">
            <div className="mb-3 grid grid-cols-2 gap-1 rounded-[10px] bg-[#ECEFF3] p-1">
              <button
                type="button"
                onClick={() => setTab("upcoming")}
                className={clsx(
                  "rounded-[8px] py-1.5 text-[13px] font-medium transition-colors cursor-pointer",
                  tab === "upcoming"
                    ? "bg-white text-[#0E72ED] shadow-xs"
                    : "text-[#68687B] hover:text-[#131619]"
                )}
              >
                Upcoming ({filteredUpcoming.length})
              </button>
              <button
                type="button"
                onClick={() => setTab("recent")}
                className={clsx(
                  "rounded-[8px] py-1.5 text-[13px] font-medium transition-colors cursor-pointer",
                  tab === "recent"
                    ? "bg-white text-[#0E72ED] shadow-xs"
                    : "text-[#68687B] hover:text-[#131619]"
                )}
              >
                Recent ({filteredRecent.length})
              </button>
            </div>

            <div className="relative mb-3">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#68687B]" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search meetings"
                aria-label="Search meetings"
                className="h-[34px] w-full rounded-[8px] border border-[#D1D5DB] bg-white pl-8 pr-3 text-[13px] text-[#131619] placeholder:text-[#8A9099] focus:border-[#0E72ED] focus:outline-none"
              />
            </div>

            {loading ? (
              <div className="space-y-2">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="h-[68px] animate-pulse rounded-[10px] bg-white" />
                ))}
              </div>
            ) : error ? (
              <div className="rounded-[10px] border border-[#FECACA] bg-[#FEF2F2] p-4 text-[13px] text-[#991B1B]">
                <p>{error}</p>
                <Button size="sm" variant="outline" onClick={fetchAll} className="mt-2">
                  <RefreshCw className="h-3.5 w-3.5" />
                  Retry
                </Button>
              </div>
            ) : activeList.length === 0 ? (
              <div className="py-10 text-center text-[13px] text-[#68687B]">
                No {tab} meetings found.
              </div>
            ) : (
              <div className="max-h-[520px] space-y-2 overflow-y-auto">
                {activeList.map((m) => {
                  const isSelected = selectedMeeting?.id === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setSelectedId(m.id)}
                      className={clsx(
                        "w-full rounded-[10px] border p-3 text-left transition-colors cursor-pointer",
                        isSelected
                          ? "border-[#0E72ED] bg-[#EBF3FE]"
                          : "border-[#E5E7EB] bg-white hover:bg-[#F2F4F7]"
                      )}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-[14px] font-semibold text-[#131619]">
                          {m.title}
                        </span>
                        <StatusBadge status={m.status} />
                      </div>
                      <div className="mt-1 flex items-center justify-between text-[12px] text-[#68687B]">
                        <span>
                          {m.meeting_type === "scheduled"
                            ? formatLocalDateTime(m.scheduled_start_at)
                            : formatLocalDateTime(m.created_at)}
                        </span>
                        {m.status !== "ended" &&
                          m.status !== "expired" &&
                          m.status !== "cancelled" && (
                            <span className="tabular-nums">
                              {formatMeetingCode(m.meeting_code)}
                            </span>
                          )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Right Pane: Detail Inspector */}
          <div className="lg:col-span-7">
            <MeetingDetail
              meeting={selectedMeeting}
              onCancelMeeting={handleCancel}
              onDeleteMeeting={handleDelete}
            />
          </div>
        </div>
      </div>
    </AppShell>
  );
}
