"use client";

import Link from "next/link";
import { AlertTriangle, CheckCircle2, LogOut, ShieldAlert } from "lucide-react";
import { formatMeetingCode } from "@/lib/formatters";
import type { MeetingTerminalReason } from "@/types/meeting";

interface MeetingStateScreenProps {
  reason: MeetingTerminalReason | "missing_session";
  meetingCode: string;
}

export function MeetingStateScreen({ reason, meetingCode }: MeetingStateScreenProps) {
  const formatted = formatMeetingCode(meetingCode);

  const config = {
    missing_session: {
      icon: AlertTriangle,
      iconBg: "bg-[#EBF3FE] text-[#0E72ED]",
      title: "Pre-Join Required",
      description: `Please enter your display name on the pre-join screen before entering meeting ${formatted}.`,
      showRejoin: true,
    },
    left: {
      icon: CheckCircle2,
      iconBg: "bg-[#E8F8EE] text-[#23B559]",
      title: "You Left the Meeting",
      description: `You have disconnected from meeting ${formatted}.`,
      showRejoin: true,
    },
    removed: {
      icon: ShieldAlert,
      iconBg: "bg-[#FEF2F2] text-[#E02828]",
      title: "Removed by Host",
      description:
        "You have been removed from this meeting by the host and cannot rejoin.",
      showRejoin: false,
    },
    ended: {
      icon: LogOut,
      iconBg: "bg-[#FEF2F2] text-[#E02828]",
      title: "Meeting Ended",
      description: "This meeting has been ended by the host for all participants.",
      showRejoin: false,
    },
    unauthorized: {
      icon: AlertTriangle,
      iconBg: "bg-[#FEF3C7] text-[#D97706]",
      title: "Session Expired",
      description: "Your meeting session is no longer valid. Please join again from the dashboard.",
      showRejoin: true,
    },
  }[reason];

  const Icon = config.icon;

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#131619] px-4 text-white">
      <div className="w-full max-w-[440px] rounded-[16px] border border-[#2D3138] bg-[#1C1F24] p-8 text-center shadow-[0_16px_40px_rgba(0,0,0,0.45)]">
        <span
          className={`mx-auto flex h-14 w-14 items-center justify-center rounded-full ${config.iconBg}`}
        >
          <Icon className="h-7 w-7" />
        </span>
        <h1 className="mt-4 text-[20px] font-semibold text-white">{config.title}</h1>
        <p className="mt-2 text-[14px] leading-relaxed text-[#A0A6B1]">
          {config.description}
        </p>

        <div className="mt-6 flex flex-wrap justify-center gap-3">
          {config.showRejoin && (
            <Link
              href={`/join/${encodeURIComponent(meetingCode)}`}
              className="inline-flex h-[40px] items-center justify-center rounded-[10px] border border-[#3A3F47] bg-[#22252A] px-4 text-[14px] font-medium text-white transition-colors hover:bg-[#2D3138]"
            >
              Rejoin Meeting
            </Link>
          )}
          <Link
            href="/"
            className="inline-flex h-[40px] items-center justify-center rounded-[10px] bg-[#0E72ED] px-5 text-[14px] font-medium text-white transition-colors hover:bg-[#0B5ED7]"
          >
            Back to Home
          </Link>
        </div>
      </div>
    </div>
  );
}
