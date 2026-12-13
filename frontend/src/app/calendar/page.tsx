"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  Calendar as CalendarIcon,
  Check,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Copy,
  Plus,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import { clsx } from "clsx";
import {
  ApiClientError,
  cancelScheduledMeeting,
  deleteEndedMeeting,
  listMeetings,
} from "@/lib/api";
import { formatLocalDateTime, formatMeetingCode, formatTimeRange } from "@/lib/formatters";
import { getHostSecret, hasHostSecret } from "@/lib/storage";
import { useAuth } from "@/contexts/AuthContext";
import type { MeetingSummary } from "@/types/meeting";
import { AppShell } from "@/components/layout/AppShell";
import { ScheduleModal } from "@/components/dashboard/ScheduleModal";
import { StatusBadge } from "@/components/ui/Badge";
import { Button, buttonClassNames } from "@/components/ui/Button";

type CalendarViewMode = "day" | "work_week" | "week";

const HOURS = Array.from({ length: 24 }, (_, i) => i);
const HOUR_HEIGHT = 56;
const WEEKDAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function addDays(d: Date, days: number): Date {
  const next = new Date(d);
  next.setDate(next.getDate() + days);
  return next;
}

function isSameDay(a: Date, b: Date): boolean {
  return (
    a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate()
  );
}

function dateKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(
    d.getDate()
  ).padStart(2, "0")}`;
}

function startOfWeekSun(d: Date): Date {
  const copy = startOfDay(d);
  copy.setDate(copy.getDate() - copy.getDay());
  return copy;
}

function startOfWorkWeekMon(d: Date): Date {
  const copy = startOfDay(d);
  const day = copy.getDay();
  const diff = day === 0 ? -6 : 1 - day;
  copy.setDate(copy.getDate() + diff);
  return copy;
}

function formatHourLabel(hour: number): string {
  if (hour === 0) return "12 AM";
  if (hour < 12) return `${hour} AM`;
  if (hour === 12) return "12 PM";
  return `${hour - 12} PM`;
}

function getMeetingStart(m: MeetingSummary): Date {
  const iso = m.scheduled_start_at ?? m.started_at ?? m.created_at;
  return new Date(iso);
}

export default function CalendarPage() {
  const [viewMode, setViewMode] = useState<CalendarViewMode>("work_week");
  const [selectedDate, setSelectedDate] = useState<Date>(() => startOfDay(new Date()));
  const [miniMonth, setMiniMonth] = useState<Date>(
    () => new Date(new Date().getFullYear(), new Date().getMonth(), 1)
  );
  const [showInstant, setShowInstant] = useState(true);
  const [meetings, setMeetings] = useState<MeetingSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [scheduleInitDate, setScheduleInitDate] = useState<string | undefined>(undefined);
  const [scheduleInitTime, setScheduleInitTime] = useState<string | undefined>(undefined);
  const [activeMeeting, setActiveMeeting] = useState<MeetingSummary | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const { user, loading: authLoading, authVersion } = useAuth();

  const fetchMeetings = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await listMeetings("all", 50);
      const merged = [...data.upcoming, ...data.recent];
      setMeetings(merged);
      setActiveMeeting((prev) =>
        prev && merged.some((m) => m.id === prev.id) ? prev : null
      );
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : "Unable to load calendar.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get("schedule") === "1") {
      setScheduleOpen(true);
    }
  }, []);

  useEffect(() => {
    if (authLoading) return;
    void fetchMeetings();
  }, [fetchMeetings, authLoading, user?.id, authVersion]);

  const visibleMeetings = useMemo(
    () => (showInstant ? meetings : meetings.filter((m) => m.meeting_type === "scheduled")),
    [meetings, showInstant]
  );

  const meetingDayKeys = useMemo(() => {
    const set = new Set<string>();
    for (const m of visibleMeetings) {
      set.add(dateKey(getMeetingStart(m)));
    }
    return set;
  }, [visibleMeetings]);

  const visibleDays = useMemo(() => {
    if (viewMode === "day") return [selectedDate];
    if (viewMode === "work_week") {
      const mon = startOfWorkWeekMon(selectedDate);
      return Array.from({ length: 5 }, (_, i) => addDays(mon, i));
    }
    const sun = startOfWeekSun(selectedDate);
    return Array.from({ length: 7 }, (_, i) => addDays(sun, i));
  }, [viewMode, selectedDate]);

  const miniDays = useMemo(() => {
    const first = new Date(miniMonth.getFullYear(), miniMonth.getMonth(), 1);
    const gridStart = addDays(first, -first.getDay());
    return Array.from({ length: 42 }, (_, i) => addDays(gridStart, i));
  }, [miniMonth]);

  const today = useMemo(() => startOfDay(new Date()), []);
  const nowMinutes = new Date().getHours() * 60 + new Date().getMinutes();

  const shiftRange = (dir: -1 | 1) => {
    const step = viewMode === "day" ? 1 : 7;
    const next = addDays(selectedDate, dir * step);
    setSelectedDate(next);
    setMiniMonth(new Date(next.getFullYear(), next.getMonth(), 1));
  };

  const headingLabel =
    viewMode === "day"
      ? selectedDate.toLocaleDateString([], {
          month: "long",
          day: "numeric",
          year: "numeric",
        })
      : selectedDate.toLocaleDateString([], { month: "long", year: "numeric" });

  const openScheduleAt = (day?: Date, hour?: number) => {
    if (day) {
      setScheduleInitDate(dateKey(day));
      setScheduleInitTime(`${String(hour ?? 10).padStart(2, "0")}:00`);
    } else {
      setScheduleInitDate(undefined);
      setScheduleInitTime(undefined);
    }
    setScheduleOpen(true);
  };

  const copyInvite = async (m: MeetingSummary) => {
    const origin = typeof window !== "undefined" ? window.location.origin : "";
    const url = origin ? `${origin}/join/${m.invite_token}` : m.invite_url;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(m.id);
      setTimeout(() => setCopiedId((prev) => (prev === m.id ? null : prev)), 2000);
    } catch {
      // Ignore
    }
  };

  const handleCancel = async (code: string) => {
    await cancelScheduledMeeting(code, getHostSecret(code));
    setActiveMeeting(null);
    await fetchMeetings();
  };

  const handleDelete = async (code: string) => {
    await deleteEndedMeeting(code, getHostSecret(code));
    setActiveMeeting(null);
    await fetchMeetings();
  };

  return (
    <AppShell>
      <div className="flex h-[calc(100dvh-56px-56px)] flex-col overflow-hidden bg-white md:h-[calc(100dvh-74px)] md:flex-row md:rounded-[12px]">
        {/* Left Calendar Sidebar matching Zoom Workplace */}
        <aside className="hidden w-[252px] shrink-0 flex-col border-r border-[#E5E7EB] bg-[#F7F8FA] p-4 md:flex">
          <button
            type="button"
            onClick={() => openScheduleAt(selectedDate, 10)}
            className="mb-4 inline-flex h-[38px] w-full items-center justify-center gap-2 rounded-full bg-[#0E72ED] text-[13px] font-semibold text-white shadow-xs transition-colors hover:bg-[#0B5ED7] cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            Add a meeting
          </button>

          {/* Mini Month Calendar */}
          <div className="rounded-[10px] border border-[#E5E7EB] bg-white p-3">
            <div className="mb-2 flex items-center justify-between">
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  aria-label="Previous year"
                  onClick={() =>
                    setMiniMonth((m) => new Date(m.getFullYear() - 1, m.getMonth(), 1))
                  }
                  className="rounded p-1 text-[#68687B] hover:bg-[#F2F4F7] cursor-pointer"
                >
                  <ChevronsLeft className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="Previous month"
                  onClick={() =>
                    setMiniMonth((m) => new Date(m.getFullYear(), m.getMonth() - 1, 1))
                  }
                  className="rounded p-1 text-[#68687B] hover:bg-[#F2F4F7] cursor-pointer"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
              </div>
              <span className="text-[12px] font-semibold text-[#131619]">
                {miniMonth.toLocaleDateString([], { month: "short", year: "numeric" })}
              </span>
              <div className="flex items-center gap-0.5">
                <button
                  type="button"
                  aria-label="Next month"
                  onClick={() =>
                    setMiniMonth((m) => new Date(m.getFullYear(), m.getMonth() + 1, 1))
                  }
                  className="rounded p-1 text-[#68687B] hover:bg-[#F2F4F7] cursor-pointer"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  aria-label="Next year"
                  onClick={() =>
                    setMiniMonth((m) => new Date(m.getFullYear() + 1, m.getMonth(), 1))
                  }
                  className="rounded p-1 text-[#68687B] hover:bg-[#F2F4F7] cursor-pointer"
                >
                  <ChevronsRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-7 text-center text-[10px] font-medium text-[#68687B]">
              {["S", "M", "T", "W", "T", "F", "S"].map((lbl, idx) => (
                <div key={idx} className="py-1">
                  {lbl}
                </div>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-y-0.5 text-center">
              {miniDays.map((d) => {
                const inMonth = d.getMonth() === miniMonth.getMonth();
                const isToday = isSameDay(d, today);
                const isSelected = isSameDay(d, selectedDate);
                const hasMeeting = meetingDayKeys.has(dateKey(d));
                return (
                  <button
                    key={dateKey(d)}
                    type="button"
                    onClick={() => setSelectedDate(startOfDay(d))}
                    className={clsx(
                      "relative mx-auto flex h-7 w-7 flex-col items-center justify-center rounded-full text-[11px] transition-colors cursor-pointer",
                      isSelected
                        ? "bg-[#0E72ED] font-semibold text-white"
                        : isToday
                          ? "bg-[#EBF3FE] font-semibold text-[#0E72ED]"
                          : inMonth
                            ? "text-[#131619] hover:bg-[#F2F4F7]"
                            : "text-[#A0A6B1] hover:bg-[#F2F4F7]"
                    )}
                  >
                    <span>{d.getDate()}</span>
                    {hasMeeting && (
                      <span
                        className={clsx(
                          "h-1 w-1 rounded-full",
                          isSelected ? "bg-white" : "bg-[#0E72ED]"
                        )}
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Calendar Filter */}
          <div className="mt-5 space-y-2">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[#68687B]">
              Filter by
            </div>
            <label className="flex items-center gap-2 text-[13px] text-[#374151] cursor-pointer">
              <input
                type="checkbox"
                checked={showInstant}
                onChange={(e) => setShowInstant(e.target.checked)}
                className="h-4 w-4 rounded border-[#CDD2D9] accent-[#0E72ED]"
              />
              <span>Show instant meetings</span>
            </label>
          </div>
        </aside>

        {/* Main Calendar Area */}
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Top Toolbar */}
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#E5E7EB] px-4 py-2.5">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setSelectedDate(today);
                  setMiniMonth(new Date(today.getFullYear(), today.getMonth(), 1));
                }}
                className="inline-flex h-[32px] items-center gap-1.5 rounded-full border border-[#CDD2D9] bg-white px-3 text-[12px] font-medium text-[#131619] hover:bg-[#F2F4F7] cursor-pointer"
              >
                <CalendarIcon className="h-3.5 w-3.5 text-[#68687B]" />
                Today
              </button>
              <button
                type="button"
                aria-label="Previous period"
                onClick={() => shiftRange(-1)}
                className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[#68687B] hover:bg-[#F2F4F7] cursor-pointer"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                aria-label="Next period"
                onClick={() => shiftRange(1)}
                className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[#68687B] hover:bg-[#F2F4F7] cursor-pointer"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
              <h1 className="ml-1 text-[16px] font-semibold text-[#131619]">{headingLabel}</h1>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => openScheduleAt(selectedDate, 10)}
                className="inline-flex h-[32px] items-center gap-1 rounded-[8px] bg-[#0E72ED] px-3 text-[12px] font-medium text-white hover:bg-[#0B5ED7] md:hidden cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" />
                Schedule
              </button>
              <button
                type="button"
                aria-label="Refresh calendar"
                onClick={() => void fetchMeetings()}
                className="flex h-[32px] w-[32px] items-center justify-center rounded-[8px] border border-[#E5E7EB] text-[#68687B] hover:bg-[#F2F4F7] cursor-pointer"
              >
                <RefreshCw className={clsx("h-3.5 w-3.5", loading && "animate-spin")} />
              </button>
              <select
                value={viewMode}
                onChange={(e) => setViewMode(e.target.value as CalendarViewMode)}
                aria-label="Change calendar view"
                className="h-[32px] rounded-[8px] border border-[#CDD2D9] bg-white px-2.5 text-[12px] font-medium text-[#131619] focus:border-[#0E72ED] focus:outline-none cursor-pointer"
              >
                <option value="day">Day</option>
                <option value="work_week">Work week</option>
                <option value="week">Week</option>
              </select>
            </div>
          </div>

          {error && (
            <div className="m-3 rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-[13px] text-[#991B1B]">
              {error}
            </div>
          )}

          {/* Day Column Headers */}
          <div className="flex shrink-0 border-b border-[#E5E7EB] bg-[#F7F8FA]">
            <div className="w-[58px] shrink-0" />
            <div
              className="grid flex-1"
              style={{ gridTemplateColumns: `repeat(${visibleDays.length}, minmax(0, 1fr))` }}
            >
              {visibleDays.map((day) => {
                const isToday = isSameDay(day, today);
                return (
                  <div
                    key={dateKey(day)}
                    className="flex flex-col items-center border-l border-[#E5E7EB] py-2"
                  >
                    <span className="text-[11px] font-medium text-[#68687B]">
                      {WEEKDAY_SHORT[day.getDay()]}
                    </span>
                    <span
                      className={clsx(
                        "mt-0.5 flex h-7 w-7 items-center justify-center rounded-full text-[13px] font-semibold",
                        isToday ? "bg-[#0E72ED] text-white" : "text-[#131619]"
                      )}
                    >
                      {day.getDate()}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Scrollable Hourly Grid */}
          <div className="flex-1 overflow-y-auto">
            <div className="relative flex" style={{ height: `${HOURS.length * HOUR_HEIGHT}px` }}>
              {/* Time Axis */}
              <div className="w-[58px] shrink-0 select-none">
                {HOURS.map((h) => (
                  <div
                    key={h}
                    className="relative pr-2 text-right text-[10px] font-medium text-[#68687B]"
                    style={{ height: `${HOUR_HEIGHT}px` }}
                  >
                    <span className="-top-2 relative">{h === 0 ? "" : formatHourLabel(h)}</span>
                  </div>
                ))}
              </div>

              {/* Day Columns */}
              <div
                className="relative grid flex-1"
                style={{ gridTemplateColumns: `repeat(${visibleDays.length}, minmax(0, 1fr))` }}
              >
                {visibleDays.map((day) => {
                  const key = dateKey(day);
                  const dayMeetings = visibleMeetings.filter(
                    (m) => dateKey(getMeetingStart(m)) === key
                  );
                  const isToday = isSameDay(day, today);
                  return (
                    <div key={key} className="relative border-l border-[#E5E7EB]">
                      {HOURS.map((h) => (
                        <button
                          key={h}
                          type="button"
                          aria-label={`Schedule meeting on ${key} at ${formatHourLabel(h)}`}
                          onClick={() => openScheduleAt(day, h)}
                          className="block w-full border-b border-[#E5E7EB]/70 transition-colors hover:bg-[#EBF3FE]/40 cursor-pointer"
                          style={{ height: `${HOUR_HEIGHT}px` }}
                        />
                      ))}

                      {/* Orange current-time indicator line */}
                      {isToday && (
                        <div
                          className="pointer-events-none absolute inset-x-0 z-10 flex items-center"
                          style={{ top: `${(nowMinutes / 60) * HOUR_HEIGHT}px` }}
                        >
                          <span className="-ml-1 h-2 w-2 rounded-full bg-[#FF742E]" />
                          <span className="h-[2px] flex-1 bg-[#FF742E]" />
                        </div>
                      )}

                      {/* Meeting Event Blocks */}
                      {dayMeetings.map((m) => {
                        const start = getMeetingStart(m);
                        const topPx =
                          ((start.getHours() * 60 + start.getMinutes()) / 60) * HOUR_HEIGHT;
                        const durationMins = Math.max(m.duration_minutes || 30, 30);
                        const heightPx = Math.max((durationMins / 60) * HOUR_HEIGHT, 28);
                        const isTerminal =
                          m.status === "ended" ||
                          m.status === "expired" ||
                          m.status === "cancelled";

                        return (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => setActiveMeeting(m)}
                            style={{ top: `${topPx + 1}px`, height: `${heightPx - 2}px` }}
                            className={clsx(
                              "absolute inset-x-1 z-20 flex flex-col overflow-hidden rounded-[6px] border-l-[3px] px-2 py-1 text-left transition-shadow hover:shadow-md cursor-pointer",
                              isTerminal
                                ? "border-[#9CA3AF] bg-[#F3F4F6] text-[#4B5563]"
                                : m.status === "active"
                                  ? "border-[#23B559] bg-[#E8F8EE] text-[#14532D]"
                                  : "border-[#0E72ED] bg-[#EBF3FE] text-[#1E3A8A]"
                            )}
                          >
                            <span className="truncate text-[11px] font-semibold leading-tight">
                              {m.title}
                            </span>
                            <span className="truncate text-[10px] opacity-80">
                              {start.toLocaleTimeString([], {
                                hour: "numeric",
                                minute: "2-digit",
                              })}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Meeting Detail Popover Dialog */}
      {activeMeeting && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setActiveMeeting(null);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={activeMeeting.title}
            className="w-full max-w-[420px] overflow-hidden rounded-[12px] border border-[#E5E7EB] bg-white shadow-[0_16px_48px_rgba(0,0,0,0.18)]"
          >
            <div className="flex items-center justify-between border-b border-[#E5E7EB] px-5 py-3.5">
              <div className="flex min-w-0 items-center gap-2">
                <h2 className="truncate text-[15px] font-semibold text-[#131619]">
                  {activeMeeting.title}
                </h2>
                <StatusBadge status={activeMeeting.status} />
              </div>
              <button
                type="button"
                onClick={() => setActiveMeeting(null)}
                aria-label="Close meeting details"
                className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[#68687B] hover:bg-[#F2F4F7] cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 p-5 text-[13px] text-[#374151]">
              <div>
                <span className="font-medium text-[#131619]">Time: </span>
                {activeMeeting.meeting_type === "scheduled"
                  ? `${formatLocalDateTime(activeMeeting.scheduled_start_at)} (${formatTimeRange(
                      activeMeeting.scheduled_start_at,
                      activeMeeting.duration_minutes
                    )})`
                  : `Instant • ${formatLocalDateTime(activeMeeting.created_at)}`}
              </div>
              <div>
                <span className="font-medium text-[#131619]">Host: </span>
                {activeMeeting.host_display_name}
              </div>
              {activeMeeting.status !== "ended" &&
                activeMeeting.status !== "expired" &&
                activeMeeting.status !== "cancelled" && (
                  <div className="tabular-nums">
                    <span className="font-medium text-[#131619]">Meeting ID: </span>
                    {formatMeetingCode(activeMeeting.meeting_code)}
                  </div>
                )}
              {activeMeeting.description && (
                <p className="rounded-[8px] bg-[#F7F8FA] p-2.5 text-[12px] text-[#68687B]">
                  {activeMeeting.description}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[#E5E7EB] bg-[#F7F8FA] px-5 py-3">
              {activeMeeting.status !== "ended" &&
              activeMeeting.status !== "expired" &&
              activeMeeting.status !== "cancelled" ? (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void copyInvite(activeMeeting)}
                  >
                    {copiedId === activeMeeting.id ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-[#23B559]" />
                        Copied
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        Copy Link
                      </>
                    )}
                  </Button>
                  {activeMeeting.status === "scheduled" &&
                    hasHostSecret(activeMeeting.meeting_code) && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void handleCancel(activeMeeting.meeting_code)}
                        className="text-[#E02828] hover:bg-[#FEF2F2]"
                      >
                        Cancel
                      </Button>
                    )}
                  <Link
                    href={
                      activeMeeting.status === "scheduled" &&
                      hasHostSecret(activeMeeting.meeting_code)
                        ? `/join/${activeMeeting.meeting_code}?intent=host`
                        : `/join/${activeMeeting.meeting_code}`
                    }
                    className={buttonClassNames({ size: "sm", variant: "primary" })}
                  >
                    {activeMeeting.status === "scheduled" &&
                    hasHostSecret(activeMeeting.meeting_code)
                      ? "Start"
                      : "Join"}
                  </Link>
                </>
              ) : (
                <Button
                  size="sm"
                  variant="danger"
                  onClick={() => void handleDelete(activeMeeting.meeting_code)}
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Delete
                </Button>
              )}
            </div>
          </div>
        </div>
      )}

      <ScheduleModal
        open={scheduleOpen}
        initialDate={scheduleInitDate}
        initialTime={scheduleInitTime}
        onClose={() => setScheduleOpen(false)}
        onScheduled={() => {
          void fetchMeetings();
        }}
      />
    </AppShell>
  );
}
