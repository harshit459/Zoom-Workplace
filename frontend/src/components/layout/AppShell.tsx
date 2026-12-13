"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Bell,
  Calendar,
  CalendarDays,
  CalendarPlus,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Disc3,
  FileText,
  LogIn,
  LogOut,
  MoreHorizontal,
  PenLine,
  Search,
  Settings,
  User as UserIcon,
} from "lucide-react";
import { clsx } from "clsx";
import { getInitials } from "@/lib/formatters";
import { getStoredDisplayName, setStoredDisplayName } from "@/lib/storage";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { AppSettingsModal, type SettingsTab } from "@/components/dashboard/AppSettingsModal";
import { QuickHubModal, type QuickHubTab } from "@/components/dashboard/QuickHubModal";

const ROUTE_LABELS: Record<string, string> = {
  "/": "Home",
  "/calendar": "Calendar",
  "/meetings": "Meetings",
  "/schedule": "Schedule Meeting",
  "/join": "Join Meeting",
};

interface HistoryEntry {
  path: string;
  label: string;
  visitedAt: string;
}

const HISTORY_KEY = "velomeet_nav_history";

function SidebarHomeIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M3.2 8.7 10 3.2l6.8 5.5v7.1a1.4 1.4 0 0 1-1.4 1.4H4.6a1.4 1.4 0 0 1-1.4-1.4V8.7Z" />
      <path d="M7.8 17.2v-4.1a2.2 2.2 0 0 1 4.4 0v4.1" />
    </svg>
  );
}

function SidebarChatIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M4.6 3.5h10.8a1.9 1.9 0 0 1 1.9 1.9v7.2a1.9 1.9 0 0 1-1.9 1.9h-2.1l2.1 2.7-4.7-2.7H4.6a1.9 1.9 0 0 1-1.9-1.9V5.4a1.9 1.9 0 0 1 1.9-1.9Z" />
    </svg>
  );
}

function SidebarCalendarIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <rect x="3" y="4.2" width="14" height="12.8" rx="2.2" />
      <path d="M6.8 2.6v2.8M13.2 2.6v2.8M3 8.2h14" />
      <circle cx="7" cy="11.6" r="0.8" fill="currentColor" stroke="none" />
      <circle cx="10" cy="11.6" r="0.8" fill="currentColor" stroke="none" />
      <circle cx="13" cy="11.6" r="0.8" fill="currentColor" stroke="none" />
    </svg>
  );
}

function SidebarContactsIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <rect x="4" y="2.8" width="12.6" height="14.4" rx="2.2" />
      <path d="M2.6 6.4h2.1M2.6 10h2.1M2.6 13.6h2.1" />
      <circle cx="10.4" cy="8.2" r="2.1" />
      <path d="M7.2 13.6a3.4 3.4 0 0 1 6.4 0" />
    </svg>
  );
}

export function AppShell({
  children,
  onDisplayNameChange,
}: {
  children: React.ReactNode;
  onDisplayNameChange?: (name: string) => void;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, isAuthenticated, signOut } = useAuth();
  const [displayName, setDisplayName] = useState("Guest");
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsInitialTab, setSettingsInitialTab] = useState<SettingsTab>("general");
  const [moreOpen, setMoreOpen] = useState(false);
  const [discoverOpen, setDiscoverOpen] = useState(false);
  const [pricingOpen, setPricingOpen] = useState(false);
  const [bellOpen, setBellOpen] = useState(false);
  const [quickHubTab, setQuickHubTab] = useState<QuickHubTab | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [draftName, setDraftName] = useState("");
  const [searchValue, setSearchValue] = useState("");
  const popoverRef = useRef<HTMLDivElement>(null);
  const historyRef = useRef<HTMLDivElement>(null);
  const moreRef = useRef<HTMLDivElement>(null);
  const discoverRef = useRef<HTMLDivElement>(null);
  const bellRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const stored = user?.name || getStoredDisplayName();
    setDisplayName(stored);
    setDraftName(stored);
  }, [user?.name]);

  useEffect(() => {
    if (!pathname) return;
    const label = ROUTE_LABELS[pathname] ?? (pathname.startsWith("/join/") ? "Pre-Join" : pathname);
    try {
      const raw = window.sessionStorage.getItem(HISTORY_KEY);
      const prev: HistoryEntry[] = raw ? (JSON.parse(raw) as HistoryEntry[]) : [];
      const next = [
        {
          path: pathname,
          label,
          visitedAt: new Date().toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }),
        },
        ...prev.filter((item) => item.path !== pathname),
      ].slice(0, 8);
      window.sessionStorage.setItem(HISTORY_KEY, JSON.stringify(next));
      setHistory(next);
    } catch {
      // Ignore storage failures
    }
  }, [pathname]);

  useEffect(() => {
    if (!popoverOpen && !historyOpen && !moreOpen && !discoverOpen && !bellOpen) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (popoverRef.current && !popoverRef.current.contains(target)) {
        setPopoverOpen(false);
      }
      if (historyRef.current && !historyRef.current.contains(target)) {
        setHistoryOpen(false);
      }
      if (moreRef.current && !moreRef.current.contains(target)) {
        setMoreOpen(false);
      }
      if (discoverRef.current && !discoverRef.current.contains(target)) {
        setDiscoverOpen(false);
      }
      if (bellRef.current && !bellRef.current.contains(target)) {
        setBellOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPopoverOpen(false);
        setHistoryOpen(false);
        setMoreOpen(false);
        setDiscoverOpen(false);
        setBellOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleKey);
    };
  }, [popoverOpen, historyOpen, moreOpen, discoverOpen, bellOpen]);

  useEffect(() => {
    const handleShortcut = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchInputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, []);

  const handleSaveName = (e: React.FormEvent) => {
    e.preventDefault();
    const saved = setStoredDisplayName(draftName);
    setDisplayName(saved);
    setDraftName(saved);
    setPopoverOpen(false);
    onDisplayNameChange?.(saved);
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = searchValue.trim();
    if (trimmed) {
      router.push(`/meetings?q=${encodeURIComponent(trimmed)}`);
    } else {
      router.push("/meetings");
    }
  };

  const isHomeActive = pathname === "/";
  const isCalendarActive = pathname === "/calendar" || pathname.startsWith("/calendar/");
  const isMoreRouteActive =
    pathname.startsWith("/meetings") ||
    pathname.startsWith("/schedule") ||
    pathname.startsWith("/join");

  return (
    <div className="flex min-h-screen flex-col bg-[#F4F5F7] text-[#131619]">
      {/* Seamless Zoom Workplace Web Top Bar (Responsive across 320px–1920px) */}
      <header className="sticky top-0 z-30 flex h-[56px] md:h-[64px] items-center justify-between gap-2 bg-white px-3 sm:px-4">
        {/* Left: zoom | Workplace + Discover products + Pricing */}
        <div className="flex min-w-0 shrink-0 items-center">
          <Link href="/" className="flex h-[36px] shrink-0 items-center gap-[10px] sm:gap-[14px] focus:outline-none">
            <span
              className="text-[28px] sm:text-[34px] md:text-[36px] font-semibold tracking-[-0.02em] text-[#0B5CFF] leading-none -mt-[3px] md:-mt-[5px]"
              style={{ fontFamily: '"Trebuchet MS", "Segoe UI", "Inter", system-ui, sans-serif' }}
            >
              zoom
            </span>
            <span className="h-[20px] sm:h-[24px] md:h-[26px] w-[1px] bg-[#CDD2D9]" aria-hidden="true" />
            <span className="text-[17px] sm:text-[20px] md:text-[22px] font-semibold tracking-[-0.015em] text-[#1D1F23] leading-none">
              Workplace
            </span>
          </Link>

          <div className="ml-5 hidden xl:flex items-center gap-6 2xl:ml-[36px] 2xl:gap-[36px]">
            <div className="relative flex items-center" ref={discoverRef}>
              <button
                type="button"
                onClick={() => setDiscoverOpen((prev) => !prev)}
                aria-expanded={discoverOpen}
                aria-haspopup="menu"
                className="inline-flex h-[32px] items-center gap-1 rounded-[7px] px-1.5 text-[14.5px] font-normal text-[#4B5563] transition-colors hover:bg-[#E7EAEE] hover:text-[#131619] cursor-pointer"
              >
                <span>Discover products</span>
                <ChevronDown className={clsx("h-4 w-4 transition-transform", discoverOpen && "rotate-180")} />
              </button>

              {discoverOpen && (
                <div
                  role="menu"
                  aria-label="Workspace tools"
                  className="absolute left-0 top-[38px] z-50 w-[220px] rounded-[10px] border border-[#E5E7EB] bg-white p-1.5 shadow-[0_12px_32px_rgba(0,0,0,0.14)]"
                >
                  <Link
                    href="/meetings"
                    role="menuitem"
                    onClick={() => setDiscoverOpen(false)}
                    className="flex items-center gap-2.5 rounded-[7px] px-3 py-2 text-[13px] text-[#131619] hover:bg-[#F2F4F7]"
                  >
                    <Calendar className="h-4 w-4 text-[#0B5CFF]" />
                    <span>Meetings</span>
                  </Link>
                  <Link
                    href="/calendar"
                    role="menuitem"
                    onClick={() => setDiscoverOpen(false)}
                    className="flex items-center gap-2.5 rounded-[7px] px-3 py-2 text-[13px] text-[#131619] hover:bg-[#F2F4F7]"
                  >
                    <CalendarDays className="h-4 w-4 text-[#0B5CFF]" />
                    <span>Calendar</span>
                  </Link>
                  <Link
                    href="/schedule"
                    role="menuitem"
                    onClick={() => setDiscoverOpen(false)}
                    className="flex items-center gap-2.5 rounded-[7px] px-3 py-2 text-[13px] text-[#131619] hover:bg-[#F2F4F7]"
                  >
                    <CalendarPlus className="h-4 w-4 text-[#0B5CFF]" />
                    <span>Schedule a meeting</span>
                  </Link>
                  <Link
                    href="/join"
                    role="menuitem"
                    onClick={() => setDiscoverOpen(false)}
                    className="flex items-center gap-2.5 rounded-[7px] px-3 py-2 text-[13px] text-[#131619] hover:bg-[#F2F4F7]"
                  >
                    <LogIn className="h-4 w-4 text-[#0B5CFF]" />
                    <span>Join a meeting</span>
                  </Link>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setDiscoverOpen(false);
                      setQuickHubTab("notes");
                    }}
                    className="flex w-full items-center gap-2.5 rounded-[7px] px-3 py-2 text-left text-[13px] text-[#131619] hover:bg-[#F2F4F7] cursor-pointer"
                  >
                    <PenLine className="h-4 w-4 text-[#7C3AED]" />
                    <span>My Notes</span>
                  </button>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => setPricingOpen(true)}
              className="inline-flex h-[32px] items-center rounded-[7px] px-1.5 text-[14.5px] font-normal text-[#4B5563] transition-colors hover:bg-[#E7EAEE] hover:text-[#131619] cursor-pointer"
            >
              Pricing
            </button>
          </div>
        </div>

        {/* Center: Back / Forward / History (24×24, 0px gap) + Search (fluid up to 242×32) */}
        <div className="hidden md:flex min-w-0 flex-1 items-center justify-center px-2 lg:px-4">
          <div className="flex items-center gap-0">
            <button
              type="button"
              onClick={() => router.back()}
              aria-label="Go back"
              title="Back"
              className="flex h-[24px] w-[24px] items-center justify-center rounded-[5px] text-[#6E7680] transition-colors hover:bg-[#E5E7EB] hover:text-[#131619] cursor-pointer"
            >
              <ChevronLeft className="h-[15px] w-[15px]" />
            </button>
            <button
              type="button"
              onClick={() => router.forward()}
              aria-label="Go forward"
              title="Forward"
              className="flex h-[24px] w-[24px] items-center justify-center rounded-[5px] text-[#6E7680] transition-colors hover:bg-[#E5E7EB] hover:text-[#131619] cursor-pointer"
            >
              <ChevronRight className="h-[15px] w-[15px]" />
            </button>

            <div className="relative" ref={historyRef}>
              <button
                type="button"
                onClick={() => setHistoryOpen((prev) => !prev)}
                aria-label="History"
                aria-expanded={historyOpen}
                title="History"
                className={clsx(
                  "flex h-[24px] w-[24px] items-center justify-center rounded-[5px] transition-colors cursor-pointer",
                  historyOpen
                    ? "bg-[#E5E7EB] text-[#131619]"
                    : "text-[#6E7680] hover:bg-[#E5E7EB] hover:text-[#131619]"
                )}
              >
                <Clock className="h-[14px] w-[14px]" />
              </button>

              {historyOpen && (
                <div
                  role="dialog"
                  aria-label="Navigation history"
                  className="absolute left-1/2 top-[34px] z-50 w-[240px] -translate-x-1/2 rounded-[10px] border border-[#E5E7EB] bg-white p-2 shadow-[0_12px_32px_rgba(0,0,0,0.14)]"
                >
                  <p className="px-2 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#6E7680]">
                    Recent pages
                  </p>
                  {history.length === 0 ? (
                    <p className="px-2 py-4 text-center text-[12.5px] text-[#6E7680]">
                      No session history yet
                    </p>
                  ) : (
                    <div className="space-y-0.5">
                      {history.map((entry) => (
                        <button
                          key={entry.path}
                          type="button"
                          onClick={() => {
                            setHistoryOpen(false);
                            router.push(entry.path);
                          }}
                          className="flex w-full items-center justify-between rounded-[7px] px-2.5 py-1.5 text-left text-[12.5px] text-[#131619] hover:bg-[#F2F4F7] cursor-pointer"
                        >
                          <span className="truncate font-medium">{entry.label}</span>
                          <span className="ml-2 shrink-0 text-[11px] text-[#6E7680] tabular-nums">
                            {entry.visitedAt}
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          <form onSubmit={handleSearchSubmit} className="relative ml-[6px] min-w-[140px] flex-1 max-w-[242px]">
            {!searchValue && (
              <span className="pointer-events-none absolute inset-0 flex items-center justify-center gap-1.5 text-[13px] text-[#6E7680]">
                <Search className="h-[14px] w-[14px]" aria-hidden="true" />
                <span>Search&nbsp;&nbsp;(Ctrl+K)</span>
              </span>
            )}
            <input
              ref={searchInputRef}
              type="search"
              value={searchValue}
              onChange={(e) => setSearchValue(e.target.value)}
              aria-label="Search meetings"
              className={clsx(
                "h-[32px] w-full rounded-[8px] border border-transparent bg-[#F1F3F6] px-3 text-[13px] text-[#131619] transition-colors focus:border-[#0E72ED] focus:bg-white focus:outline-none",
                !searchValue && "text-center"
              )}
            />
          </form>
        </div>

        {/* Right: Admin Center, Download, Upgrade (visual only) + Activity Bell + Avatar Badge */}
        <div className="relative flex shrink-0 items-center gap-2.5">
          <div className="hidden xl:flex items-center gap-3 mr-1">
            <span className="inline-flex h-[32px] items-center px-2 text-[13.5px] font-normal text-[#4B5563] select-none">
              Admin Center
            </span>
            <span className="inline-flex h-[32px] items-center justify-center rounded-[10px] bg-[#EEF2FA] px-4 text-[13px] font-semibold text-[#0B5CFF] select-none">
              Download
            </span>
            <span className="inline-flex h-[32px] items-center justify-center rounded-[10px] bg-[#0B5CFF] px-4 text-[13px] font-semibold text-white select-none">
              Upgrade
            </span>
          </div>

          <div className="relative hidden sm:block" ref={bellRef}>
            <button
              type="button"
              onClick={() => setBellOpen((prev) => !prev)}
              aria-label="Activity Center"
              aria-expanded={bellOpen}
              title="Activity Center"
              className={clsx(
                "flex h-[32px] w-[32px] items-center justify-center rounded-[8px] transition-colors cursor-pointer",
                bellOpen
                  ? "bg-[#E5E7EB] text-[#131619]"
                  : "text-[#545B64] hover:bg-[#E7EAEE] hover:text-[#131619]"
              )}
            >
              <Bell className="h-[17px] w-[17px]" />
            </button>

            {bellOpen && (
              <div
                role="dialog"
                aria-label="Activity Center"
                className="absolute right-0 top-[40px] z-50 w-[260px] rounded-[12px] border border-[#E5E7EB] bg-white p-4 text-center shadow-[0_12px_32px_rgba(0,0,0,0.14)]"
              >
                <p className="text-[13px] font-semibold text-[#131619]">Activity Center</p>
                <p className="mt-2 text-[12px] text-[#6E7680]">No new notifications.</p>
              </div>
            )}
          </div>

          <div className="relative flex shrink-0 items-center" ref={popoverRef}>
            <button
              type="button"
              onClick={() => {
                setDraftName(displayName);
                setPopoverOpen((prev) => !prev);
              }}
              className="relative flex h-[32px] w-[32px] items-center justify-center rounded-[9px] bg-[#6E7680] text-[12px] font-semibold text-white transition-colors hover:bg-[#5B636D] cursor-pointer"
              title={`${displayName} — Edit display name`}
              aria-label={`Display name: ${displayName}. Click to edit.`}
            >
              <span>{getInitials(displayName)}</span>
              <span
                className="absolute -right-[2.5px] -top-[2.5px] h-[10px] w-[10px] rounded-full border-[1.5px] border-white bg-[#09A639]"
                aria-hidden="true"
              />
            </button>

            {popoverOpen && (
              <div className="absolute right-0 top-[40px] z-50 w-[268px] rounded-[12px] border border-[#E5E7EB] bg-white p-4 shadow-[0_12px_32px_rgba(0,0,0,0.14)]">
                <div className="mb-3 flex items-center gap-2.5 border-b border-[#EEF0F3] pb-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] bg-[#6E7680] text-[13px] font-semibold text-white">
                    {getInitials(displayName)}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate text-[13px] font-semibold text-[#131619]">
                      {displayName}
                    </p>
                    {isAuthenticated && user ? (
                      <p className="truncate text-[11px] text-[#6E7680]">{user.email}</p>
                    ) : (
                      <p className="text-[11px] text-[#23B559]">Guest Mode</p>
                    )}
                  </div>
                </div>

                {isAuthenticated && user ? (
                  <div className="space-y-1">
                    <button
                      type="button"
                      onClick={() => {
                        setPopoverOpen(false);
                        setSettingsInitialTab("account");
                        setSettingsOpen(true);
                      }}
                      className="flex w-full items-center gap-2 rounded-[7px] px-2.5 py-2 text-left text-[12.5px] font-medium text-[#131619] hover:bg-[#F2F4F7] cursor-pointer"
                    >
                      <UserIcon className="h-3.5 w-3.5 text-[#0B5CFF]" />
                      Profile &amp; Security
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setPopoverOpen(false);
                        setSettingsInitialTab("general");
                        setSettingsOpen(true);
                      }}
                      className="flex w-full items-center gap-2 rounded-[7px] px-2.5 py-2 text-left text-[12.5px] font-medium text-[#4B5563] hover:bg-[#F2F4F7] hover:text-[#131619] cursor-pointer"
                    >
                      <Settings className="h-3.5 w-3.5" />
                      Settings
                    </button>
                    <div className="border-t border-[#EEF0F3] pt-1">
                      <button
                        type="button"
                        onClick={async () => {
                          setPopoverOpen(false);
                          await signOut();
                          router.push("/welcome");
                        }}
                        className="flex w-full items-center gap-2 rounded-[7px] px-2.5 py-2 text-left text-[12.5px] font-medium text-[#E02828] hover:bg-[#FEF2F2] cursor-pointer"
                      >
                        <LogOut className="h-3.5 w-3.5" />
                        Sign Out
                      </button>
                    </div>
                  </div>
                ) : (
                  <form onSubmit={handleSaveName}>
                    <label className="mb-1.5 block text-[12px] font-medium text-[#68687B]">
                      Display Name
                    </label>
                    <Input
                      value={draftName}
                      onChange={(e) => setDraftName(e.target.value)}
                      maxLength={60}
                      placeholder="Enter display name"
                      autoFocus
                    />
                    <div className="mt-3 flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setPopoverOpen(false);
                          setSettingsInitialTab("general");
                          setSettingsOpen(true);
                        }}
                        className="inline-flex items-center gap-1.5 rounded-[7px] px-2 py-1 text-[12px] font-medium text-[#4B5563] hover:bg-[#F2F4F7] hover:text-[#131619] cursor-pointer"
                      >
                        <Settings className="h-3.5 w-3.5" />
                        Settings
                      </button>
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => setPopoverOpen(false)}
                        >
                          Cancel
                        </Button>
                        <Button size="sm" type="submit">
                          <Check className="h-3.5 w-3.5" />
                          Save
                        </Button>
                      </div>
                    </div>
                    <div className="mt-3 flex items-center justify-between gap-2 border-t border-[#EEF0F3] pt-3">
                      <Link
                        href="/login"
                        onClick={() => setPopoverOpen(false)}
                        className="flex-1 rounded-[7px] bg-[#0E72ED] px-2.5 py-1.5 text-center text-[12px] font-medium text-white hover:bg-[#0B5CFF]"
                      >
                        Sign In
                      </Link>
                      <Link
                        href="/signup"
                        onClick={() => setPopoverOpen(false)}
                        className="flex-1 rounded-[7px] border border-[#D1D5DB] bg-white px-2.5 py-1.5 text-center text-[12px] font-medium text-[#131619] hover:bg-[#F2F4F7]"
                      >
                        Sign Up
                      </Link>
                    </div>
                  </form>
                )}
              </div>
            )}
          </div>
        </div>
      </header>

      <div className="flex flex-1 pb-[56px] md:pb-0">
        {/* Exact Zoom Workplace Web Left Navigation Rail (80px wide, 72×56 items, 2px gap) */}
        <aside
          aria-label="Main navigation"
          className="hidden md:flex w-[80px] shrink-0 flex-col items-center justify-between bg-[#F4F5F7] px-[4px] pb-[14px] pt-[4px]"
        >
          <div className="flex flex-col items-center gap-[2px]">
            <Link
              href="/"
              className={clsx(
                "flex h-[56px] w-[72px] flex-col items-center justify-center gap-[4px] rounded-[10px] text-[11px] font-medium transition-all",
                isHomeActive
                  ? "bg-white text-[#131619] shadow-[0_1px_4px_rgba(0,0,0,0.08)]"
                  : "text-[#545B64] hover:bg-[#E7EAEE] hover:text-[#131619]"
              )}
            >
              <SidebarHomeIcon className="h-[20px] w-[20px]" />
              <span>Home</span>
            </Link>

            <button
              type="button"
              onClick={() => setQuickHubTab("chat")}
              className="flex h-[56px] w-[72px] flex-col items-center justify-center gap-[4px] rounded-[10px] text-[11px] font-medium text-[#545B64] transition-colors hover:bg-[#E7EAEE] hover:text-[#131619] cursor-pointer"
            >
              <SidebarChatIcon className="h-[20px] w-[20px]" />
              <span>Chat</span>
            </button>

            <Link
              href="/calendar"
              className={clsx(
                "flex h-[56px] w-[72px] flex-col items-center justify-center gap-[4px] rounded-[10px] text-[11px] font-medium transition-all",
                isCalendarActive
                  ? "bg-white text-[#131619] shadow-[0_1px_4px_rgba(0,0,0,0.08)]"
                  : "text-[#545B64] hover:bg-[#E7EAEE] hover:text-[#131619]"
              )}
            >
              <SidebarCalendarIcon className="h-[20px] w-[20px]" />
              <span>Calendar</span>
            </Link>

            <button
              type="button"
              onClick={() => setQuickHubTab("contacts")}
              className="flex h-[56px] w-[72px] flex-col items-center justify-center gap-[4px] rounded-[10px] text-[11px] font-medium text-[#545B64] transition-colors hover:bg-[#E7EAEE] hover:text-[#131619] cursor-pointer"
            >
              <SidebarContactsIcon className="h-[20px] w-[20px]" />
              <span>Contacts</span>
            </button>

            <div className="relative" ref={moreRef}>
              <button
                type="button"
                onClick={() => setMoreOpen((prev) => !prev)}
                aria-expanded={moreOpen}
                aria-haspopup="menu"
                aria-label="More"
                className={clsx(
                  "flex h-[56px] w-[72px] flex-col items-center justify-center gap-[4px] rounded-[10px] text-[11px] font-medium transition-all cursor-pointer",
                  moreOpen || isMoreRouteActive
                    ? "bg-white text-[#131619] shadow-[0_1px_4px_rgba(0,0,0,0.08)]"
                    : "text-[#545B64] hover:bg-[#E7EAEE] hover:text-[#131619]"
                )}
              >
                <MoreHorizontal className="h-[18px] w-[18px]" />
                <span>More</span>
              </button>

              {moreOpen && (
                <div
                  role="menu"
                  aria-label="More navigation"
                  className="absolute left-[78px] top-0 z-50 grid w-[258px] grid-cols-3 gap-1.5 rounded-[12px] border border-[#E5E7EB] bg-white p-2.5 shadow-[0_14px_40px_rgba(0,0,0,0.16)]"
                >
                  <Link
                    href="/meetings"
                    role="menuitem"
                    onClick={() => setMoreOpen(false)}
                    className="flex flex-col items-center gap-1.5 rounded-[8px] px-2 py-2.5 text-[11px] font-medium text-[#131619] hover:bg-[#F2F4F7]"
                  >
                    <Calendar className="h-4 w-4 text-[#0B5CFF]" />
                    <span>Meetings</span>
                  </Link>
                  <Link
                    href="/schedule"
                    role="menuitem"
                    onClick={() => setMoreOpen(false)}
                    className="flex flex-col items-center gap-1.5 rounded-[8px] px-2 py-2.5 text-[11px] font-medium text-[#131619] hover:bg-[#F2F4F7]"
                  >
                    <CalendarPlus className="h-4 w-4 text-[#0B5CFF]" />
                    <span>Schedule</span>
                  </Link>
                  <Link
                    href="/join"
                    role="menuitem"
                    onClick={() => setMoreOpen(false)}
                    className="flex flex-col items-center gap-1.5 rounded-[8px] px-2 py-2.5 text-[11px] font-medium text-[#131619] hover:bg-[#F2F4F7]"
                  >
                    <LogIn className="h-4 w-4 text-[#0B5CFF]" />
                    <span>Join</span>
                  </Link>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMoreOpen(false);
                      setQuickHubTab("recordings");
                    }}
                    className="flex flex-col items-center gap-1.5 rounded-[8px] px-2 py-2.5 text-[11px] font-medium text-[#131619] hover:bg-[#F2F4F7] cursor-pointer"
                  >
                    <Disc3 className="h-4 w-4 text-[#E02828]" />
                    <span>Recordings</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMoreOpen(false);
                      setQuickHubTab("summaries");
                    }}
                    className="flex flex-col items-center gap-1.5 rounded-[8px] px-2 py-2.5 text-[11px] font-medium text-[#131619] hover:bg-[#F2F4F7] cursor-pointer"
                  >
                    <FileText className="h-4 w-4 text-[#4F46E5]" />
                    <span>Summaries</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMoreOpen(false);
                      setQuickHubTab("notes");
                    }}
                    className="flex flex-col items-center gap-1.5 rounded-[8px] px-2 py-2.5 text-[11px] font-medium text-[#131619] hover:bg-[#F2F4F7] cursor-pointer"
                  >
                    <PenLine className="h-4 w-4 text-[#7C3AED]" />
                    <span>My Notes</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            aria-label="Settings"
            title="Settings"
            className="flex h-[56px] w-[72px] flex-col items-center justify-center gap-[4px] rounded-[10px] text-[11px] font-medium text-[#545B64] transition-colors hover:bg-[#E7EAEE] hover:text-[#131619] cursor-pointer"
          >
            <Settings className="h-[18px] w-[18px]" />
            <span>Settings</span>
          </button>
        </aside>

        {/* Main Content — Elevated White Rounded Canvas (4px top, 6px right/bottom gap, 12px radius) */}
        <main className="min-w-0 flex-1 bg-white md:mb-[6px] md:mr-[6px] md:mt-[4px] md:rounded-[12px] md:border md:border-[#E5E7EB]">
          {children}
        </main>
      </div>

      {/* 56px Mobile Bottom Navigation */}
      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-0 z-30 flex h-[56px] items-center justify-around border-t border-[#E5E7EB] bg-white md:hidden"
      >
        <Link
          href="/"
          className={clsx(
            "flex flex-col items-center justify-center gap-0.5 px-3 py-1 text-[10.5px] font-medium",
            isHomeActive ? "text-[#0E72ED]" : "text-[#6E7680]"
          )}
        >
          <SidebarHomeIcon className="h-[20px] w-[20px]" />
          <span>Home</span>
        </Link>
        <button
          type="button"
          onClick={() => setQuickHubTab("chat")}
          className="flex flex-col items-center justify-center gap-0.5 px-3 py-1 text-[10.5px] font-medium text-[#6E7680]"
        >
          <SidebarChatIcon className="h-[20px] w-[20px]" />
          <span>Chat</span>
        </button>
        <Link
          href="/calendar"
          className={clsx(
            "flex flex-col items-center justify-center gap-0.5 px-3 py-1 text-[10.5px] font-medium",
            isCalendarActive ? "text-[#0E72ED]" : "text-[#6E7680]"
          )}
        >
          <SidebarCalendarIcon className="h-[20px] w-[20px]" />
          <span>Calendar</span>
        </Link>
        <button
          type="button"
          onClick={() => setQuickHubTab("contacts")}
          className="flex flex-col items-center justify-center gap-0.5 px-3 py-1 text-[10.5px] font-medium text-[#6E7680]"
        >
          <SidebarContactsIcon className="h-[20px] w-[20px]" />
          <span>Contacts</span>
        </button>
        <Link
          href="/meetings"
          className={clsx(
            "flex flex-col items-center justify-center gap-0.5 px-3 py-1 text-[10.5px] font-medium",
            isMoreRouteActive ? "text-[#0E72ED]" : "text-[#6E7680]"
          )}
        >
          <MoreHorizontal className="h-[18px] w-[18px]" />
          <span>More</span>
        </Link>
      </nav>

      <AppSettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        initialTab={settingsInitialTab}
        onDisplayNameChange={(name) => {
          setDisplayName(name);
          setDraftName(name);
          onDisplayNameChange?.(name);
        }}
      />

      <QuickHubModal tab={quickHubTab} onClose={() => setQuickHubTab(null)} />

      {pricingOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setPricingOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Pricing"
            className="w-full max-w-[400px] rounded-[12px] border border-[#E5E7EB] bg-white p-6 text-center shadow-[0_20px_60px_rgba(0,0,0,0.18)]"
          >
            <h2 className="text-[18px] font-semibold text-[#131619]">
              Free Guest Workspace
            </h2>
            <p className="mt-2 text-[13px] leading-relaxed text-[#6E7680]">
              This Zoom Workplace clone is completely free to use with no subscription, billing, or user account required.
            </p>
            <div className="mt-5">
              <Button size="sm" onClick={() => setPricingOpen(false)}>
                Close
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
