"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Disc3,
  FileText,
  MoreHorizontal,
  PenLine,
  Plus,
  RefreshCw,
} from "lucide-react";
import { clsx } from "clsx";
import {
  ApiClientError,
  cancelScheduledMeeting,
  createInstantMeeting,
  deleteEndedMeeting,
  joinMeeting,
  listMeetings,
} from "@/lib/api";
import {
  ensureUniqueTabSession,
  getGlobalDisplayName,
  getHostSecret,
  getJoinProof,
  getOrCreateClientSessionId,
  hasHostSecret,
  recordJoinSuccess,
  rotateClientSessionId,
  saveJoinSession,
  setHostSecret,
  setStoredDisplayName,
} from "@/lib/storage";
import { useAuth } from "@/contexts/AuthContext";
import type { MeetingSummary } from "@/types/meeting";
import { AppShell } from "@/components/layout/AppShell";
import { ActionGrid } from "@/components/dashboard/ActionGrid";
import { LiveClockCard } from "@/components/dashboard/LiveClockCard";
import { MeetingList } from "@/components/dashboard/MeetingList";
import { JoinModal } from "@/components/dashboard/JoinModal";
import { QuickHubModal, type QuickHubTab } from "@/components/dashboard/QuickHubModal";
import { InstantJoinFlow } from "@/components/dashboard/InstantJoinFlow";

function isSameCalendarDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function formatDayHeading(date: Date): string {
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const tomorrow = new Date(today);
  tomorrow.setDate(today.getDate() + 1);
  const shortDate = date.toLocaleDateString([], { month: "short", day: "numeric" });

  if (isSameCalendarDay(date, today)) return `Today, ${shortDate}`;
  if (isSameCalendarDay(date, yesterday)) return `Yesterday, ${shortDate}`;
  if (isSameCalendarDay(date, tomorrow)) return `Tomorrow, ${shortDate}`;
  return date.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
}

function buildMonthGrid(year: number, month: number): Array<{ date: Date; inMonth: boolean }> {
  const firstDay = new Date(year, month, 1);
  const startOffset = firstDay.getDay();
  const cells: Array<{ date: Date; inMonth: boolean }> = [];
  for (let i = 0; i < 42; i++) {
    const cellDate = new Date(year, month, i - startOffset + 1);
    cells.push({ date: cellDate, inMonth: cellDate.getMonth() === month });
  }
  return cells;
}

export default function HomePage() {
  const router = useRouter();
  const [upcoming, setUpcoming] = useState<MeetingSummary[]>([]);
  const [recent, setRecent] = useState<MeetingSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [selectedDate, setSelectedDate] = useState<Date>(() => new Date());
  const [pickerMonth, setPickerMonth] = useState<Date>(() => new Date());
  const [dateHeadingMounted, setDateHeadingMounted] = useState(false);
  const [datePickerOpen, setDatePickerOpen] = useState(false);

  useEffect(() => {
    setDateHeadingMounted(true);
  }, []);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [filterByDate, setFilterByDate] = useState(false);
  const [filterHostedByYou, setFilterHostedByYou] = useState(false);

  const [creatingInstant, setCreatingInstant] = useState(false);
  const [instantError, setInstantError] = useState<string | null>(null);
  const [instantMeeting, setInstantMeeting] = useState<MeetingSummary | null>(null);
  const [instantStage, setInstantStage] = useState<"idle" | "joining" | "mic_prompt">("idle");
  const [instantEntering, setInstantEntering] = useState(false);
  const [instantJoinError, setInstantJoinError] = useState<string | null>(null);

  const [joinOpen, setJoinOpen] = useState(false);
  const [quickHubTab, setQuickHubTab] = useState<QuickHubTab | null>(null);

  const datePickerRef = useRef<HTMLDivElement>(null);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  const tabGuardRef = useRef<{ cleanup: () => void } | null>(null);

  useEffect(() => {
    return () => {
      tabGuardRef.current?.cleanup();
      tabGuardRef.current = null;
    };
  }, []);

  const fetchMeetings = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await listMeetings("all", 50);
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

  const { user, loading: authLoading, authVersion } = useAuth();

  useEffect(() => {
    if (authLoading) return;
    void fetchMeetings();
  }, [fetchMeetings, authLoading, user?.id, authVersion]);

  useEffect(() => {
    if (!datePickerOpen && !moreMenuOpen) return;
    const onOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (datePickerRef.current && !datePickerRef.current.contains(target)) {
        setDatePickerOpen(false);
      }
      if (moreMenuRef.current && !moreMenuRef.current.contains(target)) {
        setMoreMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setDatePickerOpen(false);
        setMoreMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onOutside);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onOutside);
      document.removeEventListener("keydown", onKey);
    };
  }, [datePickerOpen, moreMenuOpen]);

  const applyFilters = useCallback(
    (list: MeetingSummary[]) =>
      list.filter((m) => {
        if (filterHostedByYou && !hasHostSecret(m.meeting_code)) return false;
        if (filterByDate) {
          const refIso =
            m.meeting_type === "scheduled" && m.scheduled_start_at
              ? m.scheduled_start_at
              : m.created_at;
          if (!isSameCalendarDay(new Date(refIso), selectedDate)) return false;
        }
        return true;
      }),
    [filterByDate, filterHostedByYou, selectedDate]
  );

  const visibleUpcoming = useMemo(() => applyFilters(upcoming), [applyFilters, upcoming]);
  const visibleRecent = useMemo(() => applyFilters(recent), [applyFilters, recent]);

  const stepDay = (delta: number) => {
    setSelectedDate((prev) => {
      const next = new Date(prev);
      next.setDate(prev.getDate() + delta);
      setPickerMonth(new Date(next.getFullYear(), next.getMonth(), 1));
      return next;
    });
    setFilterByDate(true);
  };

  const resetToToday = () => {
    const today = new Date();
    setSelectedDate(today);
    setPickerMonth(new Date(today.getFullYear(), today.getMonth(), 1));
    setFilterByDate(false);
  };

  const handleNewMeeting = async () => {
    setCreatingInstant(true);
    setInstantError(null);
    setInstantJoinError(null);
    setInstantStage("joining");
    try {
      const hostName = getGlobalDisplayName();
      tabGuardRef.current?.cleanup();
      const guard = ensureUniqueTabSession();
      tabGuardRef.current = guard;
      const [res] = await Promise.all([
        createInstantMeeting({
          host_display_name: hostName,
          title: "Zoom Meeting",
        }),
        guard.ready.catch(() => undefined),
      ]);
      setHostSecret(res.meeting.meeting_code, res.host_secret);
      setInstantMeeting(res.meeting);
      setInstantStage("mic_prompt");
    } catch (err) {
      tabGuardRef.current?.cleanup();
      tabGuardRef.current = null;
      setInstantStage("idle");
      setInstantError(
        err instanceof ApiClientError
          ? err.message
          : "Unable to create instant meeting."
      );
    } finally {
      setCreatingInstant(false);
    }
  };

  const enterInstantMeeting = async (useMedia: boolean) => {
    if (!instantMeeting) return;
    setInstantEntering(true);
    setInstantJoinError(null);
    let initialMuted = !useMedia;
    let initialVideoOn = useMedia;
    try {
      if (useMedia && typeof navigator !== "undefined" && navigator.mediaDevices?.getUserMedia) {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: true });
          initialMuted = stream.getAudioTracks().length === 0;
          initialVideoOn = stream.getVideoTracks().length > 0;
          stream.getTracks().forEach((track) => track.stop());
        } catch {
          // Combined prompt denied or one device missing — enter safely muted/off
          initialMuted = true;
          initialVideoOn = false;
        }
      }

      const hostName = getGlobalDisplayName();
      setStoredDisplayName(hostName, "global");
      const meetingCode = instantMeeting.meeting_code;
      const explicitHostSecret = getHostSecret(meetingCode);
      const attemptJoin = (sessionId: string) =>
        joinMeeting(
          meetingCode,
          {
            display_name: hostName,
            client_session_id: sessionId,
            initial_muted: initialMuted,
            initial_video_on: initialVideoOn,
            ...getJoinProof(meetingCode, sessionId),
          },
          explicitHostSecret
        );

      let clientSessionId = getOrCreateClientSessionId();
      let joinRes;
      try {
        joinRes = await attemptJoin(clientSessionId);
      } catch (err) {
        if (!(err instanceof ApiClientError) || err.code !== "PARTICIPANT_SESSION_CONFLICT") {
          throw err;
        }
        clientSessionId = rotateClientSessionId();
        joinRes = await attemptJoin(clientSessionId);
      }

      recordJoinSuccess(meetingCode, clientSessionId, joinRes.rejoin_token);
      saveJoinSession(meetingCode, joinRes);
      tabGuardRef.current?.cleanup();
      tabGuardRef.current = null;
      setInstantStage("joining");
      router.push(`/room/${meetingCode}`);
    } catch (err) {
      setInstantJoinError(
        err instanceof ApiClientError
          ? err.message
          : "Unable to enter the meeting. Please try again."
      );
      setInstantEntering(false);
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

  const monthCells = useMemo(
    () => buildMonthGrid(pickerMonth.getFullYear(), pickerMonth.getMonth()),
    [pickerMonth]
  );

  if (instantStage !== "idle") {
    return (
      <AppShell>
        <InstantJoinFlow
          stage={instantStage}
          busy={instantEntering}
          error={instantJoinError}
          onUseMicrophone={() => void enterInstantMeeting(true)}
          onContinueWithoutMicrophone={() => void enterInstantMeeting(false)}
          onCancel={() => {
            tabGuardRef.current?.cleanup();
            tabGuardRef.current = null;
            setInstantStage("idle");
            setInstantMeeting(null);
            setInstantJoinError(null);
            void fetchMeetings();
          }}
        />
      </AppShell>
    );
  }

  return (
    <AppShell>
      <div className="mx-auto max-w-[632px] px-4 pb-10 pt-[48px] md:pt-[64px]">
        {instantError && (
          <div className="mb-6 rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] px-4 py-3 text-[13px] text-[#991B1B]">
            {instantError}
          </div>
        )}

        {/* Centered Live Clock & Date (Exact 28px gap to Action Tiles) */}
        <div className="mb-[28px]">
          <LiveClockCard />
        </div>

        {/* Centered Horizontal Action Row (Exact 24px gap to Pill Cards) */}
        <div className="mb-[24px]">
          <ActionGrid
            onNewMeeting={handleNewMeeting}
            onJoin={() => setJoinOpen(true)}
            onSchedule={() => router.push("/calendar?schedule=1")}
            onViewMeetings={() => router.push("/meetings")}
            creatingInstant={creatingInstant}
          />
        </div>

        {/* Recordings / Summaries / My Notes Pill Cards (stack cleanly on narrow phones, no truncation) */}
        <div className="mb-[26px] grid grid-cols-3 gap-2 sm:gap-[16px]">
          <button
            type="button"
            onClick={() => setQuickHubTab("recordings")}
            className="flex min-h-[68px] flex-col items-center justify-center gap-1.5 rounded-[12px] border border-[#E5E7EB] bg-white px-2 py-2.5 text-[12px] font-semibold text-[#1D1F23] transition-colors hover:bg-[#F7F8FA] cursor-pointer sm:h-[56px] sm:min-h-0 sm:flex-row sm:justify-start sm:gap-[12px] sm:px-[16px] sm:py-0 sm:text-[13px]"
          >
            <span className="flex h-[32px] w-[32px] shrink-0 items-center justify-center rounded-[8px] bg-[#FEE2E2] text-[#E02828]">
              <Disc3 className="h-[16px] w-[16px]" />
            </span>
            <span className="text-center leading-tight sm:truncate sm:text-left">Recordings</span>
          </button>

          <button
            type="button"
            onClick={() => setQuickHubTab("summaries")}
            className="flex min-h-[68px] flex-col items-center justify-center gap-1.5 rounded-[12px] border border-[#E5E7EB] bg-white px-2 py-2.5 text-[12px] font-semibold text-[#1D1F23] transition-colors hover:bg-[#F7F8FA] cursor-pointer sm:h-[56px] sm:min-h-0 sm:flex-row sm:justify-start sm:gap-[12px] sm:px-[16px] sm:py-0 sm:text-[13px]"
          >
            <span className="flex h-[32px] w-[32px] shrink-0 items-center justify-center rounded-[8px] bg-[#EEF2FF] text-[#4F46E5]">
              <FileText className="h-[16px] w-[16px]" />
            </span>
            <span className="text-center leading-tight sm:truncate sm:text-left">Summaries</span>
          </button>

          <button
            type="button"
            onClick={() => setQuickHubTab("notes")}
            className="flex min-h-[68px] flex-col items-center justify-center gap-1.5 rounded-[12px] border border-[#E5E7EB] bg-white px-2 py-2.5 text-[12px] font-semibold text-[#1D1F23] transition-colors hover:bg-[#F7F8FA] cursor-pointer sm:h-[56px] sm:min-h-0 sm:flex-row sm:justify-start sm:gap-[12px] sm:px-[16px] sm:py-0 sm:text-[13px]"
          >
            <span className="flex h-[32px] w-[32px] shrink-0 items-center justify-center rounded-[8px] bg-[#F3E8FF] text-[#7C3AED]">
              <PenLine className="h-[16px] w-[16px]" />
            </span>
            <span className="text-center leading-tight sm:truncate sm:text-left">My Notes</span>
          </button>
        </div>

        {/* Centered "Today, Dec 13 v" Heading (Exact 32px height, hydration-safe) */}
        <div className="relative mb-[6px] flex h-[32px] items-center justify-center" ref={datePickerRef}>
          <button
            type="button"
            onClick={() => {
              setPickerMonth(new Date(selectedDate.getFullYear(), selectedDate.getMonth(), 1));
              setDatePickerOpen((prev) => !prev);
            }}
            aria-expanded={datePickerOpen}
            aria-label={dateHeadingMounted ? `Select calendar date: ${formatDayHeading(selectedDate)}` : "Select calendar date"}
            className="inline-flex items-center gap-1 rounded-[6px] px-2 py-1 text-[14px] font-semibold text-[#1D1F23] transition-colors hover:bg-[#F2F4F7] cursor-pointer"
          >
            <span>{dateHeadingMounted ? formatDayHeading(selectedDate) : "Today"}</span>
            <ChevronDown
              className={clsx(
                "h-3.5 w-3.5 text-[#6E7680] transition-transform",
                datePickerOpen && "rotate-180"
              )}
            />
          </button>

          {datePickerOpen && (
            <div
              role="dialog"
              aria-label="Select date"
              className="absolute top-[36px] z-40 w-[280px] max-w-[calc(100vw-32px)] rounded-[12px] border border-[#E5E7EB] bg-white p-3.5 shadow-[0_14px_38px_rgba(0,0,0,0.14)]"
            >
              <div className="mb-2.5 flex items-center justify-between">
                <div className="flex items-center gap-0.5">
                  <button
                    type="button"
                    aria-label="Previous year"
                    onClick={() =>
                      setPickerMonth(
                        (m) => new Date(m.getFullYear() - 1, m.getMonth(), 1)
                      )
                    }
                    className="flex h-6 w-6 items-center justify-center rounded-[5px] text-[#6E7680] hover:bg-[#F2F4F7] cursor-pointer"
                  >
                    <ChevronsLeft className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Previous month"
                    onClick={() =>
                      setPickerMonth(
                        (m) => new Date(m.getFullYear(), m.getMonth() - 1, 1)
                      )
                    }
                    className="flex h-6 w-6 items-center justify-center rounded-[5px] text-[#6E7680] hover:bg-[#F2F4F7] cursor-pointer"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                  </button>
                </div>

                <span className="text-[13px] font-semibold text-[#131619]">
                  {pickerMonth.toLocaleDateString([], { month: "long", year: "numeric" })}
                </span>

                <div className="flex items-center gap-0.5">
                  <button
                    type="button"
                    aria-label="Next month"
                    onClick={() =>
                      setPickerMonth(
                        (m) => new Date(m.getFullYear(), m.getMonth() + 1, 1)
                      )
                    }
                    className="flex h-6 w-6 items-center justify-center rounded-[5px] text-[#6E7680] hover:bg-[#F2F4F7] cursor-pointer"
                  >
                    <ChevronRight className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label="Next year"
                    onClick={() =>
                      setPickerMonth(
                        (m) => new Date(m.getFullYear() + 1, m.getMonth(), 1)
                      )
                    }
                    className="flex h-6 w-6 items-center justify-center rounded-[5px] text-[#6E7680] hover:bg-[#F2F4F7] cursor-pointer"
                  >
                    <ChevronsRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-7 gap-y-1 text-center text-[11px] font-medium text-[#6E7680]">
                {["S", "M", "T", "W", "T", "F", "S"].map((day, idx) => (
                  <span key={`${day}-${idx}`} className="py-1">
                    {day}
                  </span>
                ))}
              </div>

              <div className="mt-0.5 grid grid-cols-7 gap-y-0.5 text-center">
                {monthCells.map(({ date, inMonth }) => {
                  const isSelected = isSameCalendarDay(date, selectedDate);
                  const isToday = isSameCalendarDay(date, new Date());
                  return (
                    <button
                      key={date.toISOString()}
                      type="button"
                      onClick={() => {
                        setSelectedDate(date);
                        setFilterByDate(true);
                        setDatePickerOpen(false);
                      }}
                      className={clsx(
                        "mx-auto flex h-8 w-8 items-center justify-center rounded-full text-[12px] transition-colors cursor-pointer",
                        isSelected
                          ? "bg-[#0B5CFF] font-semibold text-white"
                          : isToday
                            ? "border border-[#0B5CFF] font-semibold text-[#0B5CFF] hover:bg-[#EBF3FE]"
                            : inMonth
                              ? "text-[#131619] hover:bg-[#F2F4F7]"
                              : "text-[#9CA3AF] hover:bg-[#F2F4F7]"
                      )}
                    >
                      {date.getDate()}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Clean Zoom Web Today Card (Exact 44px toolbar, 16px side inset, 24px controls, 8px gap) */}
        <div className="overflow-visible rounded-[12px] border border-[#E5E7EB] bg-white">
          <div className="flex h-[44px] items-center justify-between border-b border-[#E5E7EB] px-[16px]">
            <div className="flex items-center gap-[8px]">
              <button
                type="button"
                onClick={resetToToday}
                className="inline-flex h-[24px] items-center gap-1.5 rounded-full border border-[#D1D5DB] bg-white px-2.5 text-[12px] font-medium text-[#1D1F23] transition-colors hover:bg-[#F2F4F7] cursor-pointer"
              >
                <CalendarDays className="h-[13px] w-[13px] text-[#6E7680]" />
                <span>Today</span>
              </button>
              <button
                type="button"
                onClick={() => stepDay(-1)}
                aria-label="Previous day"
                title="Previous day"
                className="flex h-[24px] w-[24px] items-center justify-center rounded-[6px] text-[#6E7680] transition-colors hover:bg-[#F2F4F7] hover:text-[#1D1F23] cursor-pointer"
              >
                <ChevronLeft className="h-[15px] w-[15px]" />
              </button>
              <button
                type="button"
                onClick={() => stepDay(1)}
                aria-label="Next day"
                title="Next day"
                className="flex h-[24px] w-[24px] items-center justify-center rounded-[6px] text-[#6E7680] transition-colors hover:bg-[#F2F4F7] hover:text-[#1D1F23] cursor-pointer"
              >
                <ChevronRight className="h-[15px] w-[15px]" />
              </button>
            </div>

            <div className="relative flex items-center gap-[4px]" ref={moreMenuRef}>
              <button
                type="button"
                onClick={() => router.push("/calendar?schedule=1")}
                aria-label="Schedule a meeting"
                title="Schedule a meeting"
                className="flex h-[24px] w-[24px] items-center justify-center rounded-[6px] text-[#6E7680] transition-colors hover:bg-[#F2F4F7] hover:text-[#1D1F23] cursor-pointer"
              >
                <Plus className="h-[15px] w-[15px]" />
              </button>
              <button
                type="button"
                onClick={() => setMoreMenuOpen((prev) => !prev)}
                aria-label="More calendar actions"
                aria-expanded={moreMenuOpen}
                aria-haspopup="menu"
                title="Filter & refresh"
                className={clsx(
                  "flex h-[24px] w-[24px] items-center justify-center rounded-[6px] transition-colors cursor-pointer",
                  moreMenuOpen
                    ? "bg-[#F2F4F7] text-[#1D1F23]"
                    : "text-[#6E7680] hover:bg-[#F2F4F7] hover:text-[#1D1F23]"
                )}
              >
                <MoreHorizontal className="h-[15px] w-[15px]" />
              </button>

              {moreMenuOpen && (
                <div
                  role="menu"
                  aria-label="Filter meetings"
                  className="absolute right-0 bottom-[34px] z-40 w-[210px] rounded-[10px] border border-[#E5E7EB] bg-white p-1.5 text-[12.5px] text-[#131619] shadow-[0_12px_32px_rgba(0,0,0,0.14)]"
                >
                  <p className="px-2.5 pb-1 pt-1 text-[11px] font-medium text-[#6E7680]">
                    Filter by
                  </p>
                  <button
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={filterHostedByYou}
                    onClick={() => {
                      setFilterHostedByYou((prev) => !prev);
                      setMoreMenuOpen(false);
                    }}
                    className="flex w-full items-center justify-between rounded-[7px] px-2.5 py-1.5 text-left hover:bg-[#F2F4F7] cursor-pointer"
                  >
                    <span>Hosted by you</span>
                    {filterHostedByYou && <Check className="h-3.5 w-3.5 text-[#0B5CFF]" />}
                  </button>
                  <button
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={filterByDate}
                    onClick={() => {
                      setFilterByDate((prev) => !prev);
                      setMoreMenuOpen(false);
                    }}
                    className="flex w-full items-center justify-between rounded-[7px] px-2.5 py-1.5 text-left hover:bg-[#F2F4F7] cursor-pointer"
                  >
                    <span>Selected date only</span>
                    {filterByDate && <Check className="h-3.5 w-3.5 text-[#0B5CFF]" />}
                  </button>
                  <div className="my-1 border-t border-[#EEF0F3]" />
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      void fetchMeetings();
                    }}
                    className="flex w-full items-center gap-2 rounded-[7px] px-2.5 py-1.5 text-left hover:bg-[#F2F4F7] cursor-pointer"
                  >
                    <RefreshCw className="h-3.5 w-3.5 text-[#6E7680]" />
                    <span>Refresh</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          <MeetingList
            upcoming={visibleUpcoming}
            recent={visibleRecent}
            loading={loading}
            error={error}
            onRetry={fetchMeetings}
            onScheduleClick={() => router.push("/calendar?schedule=1")}
            onCancelMeeting={handleCancelMeeting}
            onDeleteMeeting={handleDeleteMeeting}
          />

          <div className="flex items-center justify-between border-t border-[#E5E7EB] px-4 py-2.5">
            <Link
              href="/meetings"
              className="inline-flex items-center gap-1 text-[12px] font-medium text-[#6E7680] transition-colors hover:text-[#1D1F23]"
            >
              <span>View all meetings</span>
              <ChevronRight className="h-3.5 w-3.5" />
            </Link>
            {(filterByDate || filterHostedByYou) && (
              <button
                type="button"
                onClick={() => {
                  setFilterByDate(false);
                  setFilterHostedByYou(false);
                }}
                className="text-[11.5px] font-medium text-[#0B5CFF] hover:underline cursor-pointer"
              >
                Clear filters
              </button>
            )}
          </div>
        </div>
      </div>

      <JoinModal open={joinOpen} onClose={() => setJoinOpen(false)} />
      <QuickHubModal tab={quickHubTab} onClose={() => setQuickHubTab(null)} />
    </AppShell>
  );
}
