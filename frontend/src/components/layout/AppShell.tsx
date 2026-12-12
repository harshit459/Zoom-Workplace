"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Calendar, CalendarDays, CalendarPlus, Check, Home, LogIn, Video } from "lucide-react";
import { clsx } from "clsx";
import { getInitials } from "@/lib/formatters";
import { getStoredDisplayName, setStoredDisplayName } from "@/lib/storage";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";

interface NavItem {
  href: string;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}

const NAV_ITEMS: NavItem[] = [
  { href: "/", label: "Home", icon: Home },
  { href: "/calendar", label: "Calendar", icon: CalendarDays },
  { href: "/meetings", label: "Meetings", icon: Calendar },
  { href: "/schedule", label: "Schedule", icon: CalendarPlus },
  { href: "/join", label: "Join", icon: LogIn },
];

export function AppShell({
  children,
  onDisplayNameChange,
}: {
  children: React.ReactNode;
  onDisplayNameChange?: (name: string) => void;
}) {
  const pathname = usePathname();
  const [displayName, setDisplayName] = useState("Guest");
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [draftName, setDraftName] = useState("");
  const popoverRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const stored = getStoredDisplayName();
    setDisplayName(stored);
    setDraftName(stored);
  }, []);

  useEffect(() => {
    if (!popoverOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setPopoverOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [popoverOpen]);

  const handleSaveName = (e: React.FormEvent) => {
    e.preventDefault();
    const saved = setStoredDisplayName(draftName);
    setDisplayName(saved);
    setDraftName(saved);
    setPopoverOpen(false);
    onDisplayNameChange?.(saved);
  };

  return (
    <div className="flex min-h-screen flex-col bg-white text-[#131619]">
      {/* 56px Desktop / 52px Mobile Top App Bar */}
      <header className="sticky top-0 z-30 flex h-[52px] md:h-[56px] items-center justify-between border-b border-[#E5E7EB] bg-white px-4 md:px-5">
        <Link href="/" className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-[9px] bg-[#0E72ED] text-white">
            <Video className="h-4 w-4" />
          </span>
          <span className="text-[16px] font-semibold tracking-tight text-[#131619]">
            Zoom <span className="font-normal text-[#68687B]">Workplace</span>
          </span>
        </Link>

        {/* Editable Display Name Pill */}
        <div className="relative" ref={popoverRef}>
          <button
            type="button"
            onClick={() => {
              setDraftName(displayName);
              setPopoverOpen((prev) => !prev);
            }}
            className="flex items-center gap-2 rounded-[10px] border border-[#E5E7EB] bg-[#F7F8FA] px-2.5 py-1.5 text-[13px] font-medium text-[#131619] transition-colors hover:bg-[#F2F4F7] cursor-pointer"
            title="Edit your display name"
          >
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#0E72ED] text-[11px] font-semibold text-white">
              {getInitials(displayName)}
            </span>
            <span className="max-w-[120px] truncate">{displayName}</span>
          </button>

          {popoverOpen && (
            <form
              onSubmit={handleSaveName}
              className="absolute right-0 mt-2 w-[260px] rounded-[12px] border border-[#E5E7EB] bg-white p-3.5 shadow-[0_12px_32px_rgba(0,0,0,0.12)]"
            >
              <label className="mb-1.5 block text-[12px] font-medium text-[#68687B]">
                Your Display Name
              </label>
              <Input
                value={draftName}
                onChange={(e) => setDraftName(e.target.value)}
                maxLength={60}
                placeholder="Enter display name"
                autoFocus
              />
              <div className="mt-3 flex justify-end gap-2">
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
            </form>
          )}
        </div>
      </header>

      <div className="flex flex-1 pb-[76px] md:pb-0">
        {/* 68px Desktop Left Navigation Rail */}
        <aside
          aria-label="Main navigation"
          className="hidden md:flex w-[68px] shrink-0 flex-col items-center gap-1.5 border-r border-[#E5E7EB] bg-[#F7F8FA] py-3"
        >
          {NAV_ITEMS.map((item) => {
            const active =
              item.href === "/"
                ? pathname === "/"
                : pathname === item.href || pathname.startsWith(`${item.href}/`);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={clsx(
                  "flex w-[56px] flex-col items-center justify-center gap-1 rounded-[10px] py-2 text-[11px] font-medium transition-colors",
                  active
                    ? "bg-[#EBF3FE] text-[#0E72ED]"
                    : "text-[#68687B] hover:bg-[#ECEFF3] hover:text-[#131619]"
                )}
              >
                <Icon className="h-[18px] w-[18px]" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </aside>

        {/* Main Content */}
        <main className="flex-1 bg-white">{children}</main>
      </div>

      {/* 56px Mobile Bottom Navigation */}
      <nav
        aria-label="Mobile navigation"
        className="fixed inset-x-0 bottom-0 z-30 flex h-[56px] items-center justify-around border-t border-[#E5E7EB] bg-white md:hidden"
      >
        {NAV_ITEMS.map((item) => {
          const active =
            item.href === "/"
              ? pathname === "/"
              : pathname === item.href || pathname.startsWith(`${item.href}/`);
          const Icon = item.icon;
          return (
            <Link
              key={item.href}
              href={item.href}
              className={clsx(
                "flex flex-col items-center justify-center gap-0.5 px-3 py-1 text-[11px] font-medium",
                active ? "text-[#0E72ED]" : "text-[#68687B]"
              )}
            >
              <Icon className="h-[18px] w-[18px]" />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
