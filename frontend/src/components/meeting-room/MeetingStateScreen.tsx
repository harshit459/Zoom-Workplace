"use client";

import Link from "next/link";
import { AlertTriangle, CheckCircle2, Info, ShieldAlert } from "lucide-react";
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
      primaryLabel: "Back to Home",
    },
    left: {
      icon: CheckCircle2,
      iconBg: "bg-[#E8F8EE] text-[#23B559]",
      title: "You have left the meeting",
      description: `You have disconnected from meeting ${formatted}.`,
      showRejoin: true,
      primaryLabel: "OK",
    },
    removed: {
      icon: ShieldAlert,
      iconBg: "bg-[#FEF2F2] text-[#E02828]",
      title: "Removed by Host",
      description:
        "You have been removed from this meeting by the host and cannot rejoin.",
      showRejoin: false,
      primaryLabel: "OK",
    },
    ended: {
      icon: Info,
      iconBg: "bg-[#EBF3FE] text-[#0E72ED]",
      title: "This meeting has been ended by host",
      description: "Thank you for attending. You can now close this window or return home.",
      showRejoin: false,
      primaryLabel: "OK",
    },
    unauthorized: {
      icon: AlertTriangle,
      iconBg: "bg-[#FEF3C7] text-[#D97706]",
      title: "Session Expired",
      description:
        "Your meeting session is no longer valid. Please join again from the dashboard.",
      showRejoin: true,
      primaryLabel: "Back to Home",
    },
  }[reason];

  const Icon = config.icon;

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F7F8FA] px-4 text-[#131619]">
      <div className="w-full max-w-[440px] rounded-[12px] border border-[#E5E7EB] bg-white p-8 text-center shadow-[0_8px_28px_rgba(0,0,0,0.06)]">
        <span
          className={`mx-auto flex h-12 w-12 items-center justify-center rounded-full ${config.iconBg}`}
        >
          <Icon className="h-6 w-6" />
        </span>
        <h1 className="mt-4 text-[18px] font-semibold text-[#131619]">{config.title}</h1>
        <p className="mt-2 text-[13px] leading-relaxed text-[#68687B]">
          {config.description}
        </p>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
          {config.showRejoin && (
            <Link
              href={`/join/${encodeURIComponent(meetingCode)}`}
              className="inline-flex h-[38px] items-center justify-center rounded-[8px] border border-[#CDD2D9] bg-white px-4 text-[13px] font-medium text-[#131619] transition-colors hover:bg-[#F2F4F7]"
            >
              Rejoin Meeting
            </Link>
          )}
          <Link
            href="/"
            className="inline-flex h-[38px] items-center justify-center rounded-[8px] bg-[#0E72ED] px-6 text-[13px] font-semibold text-white transition-colors hover:bg-[#0B5ED7]"
          >
            {config.primaryLabel}
          </Link>
        </div>
      </div>
    </div>
  );
}
