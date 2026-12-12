import { clsx } from "clsx";
import type { MeetingStatus } from "@/types/meeting";

const STATUS_STYLES: Record<MeetingStatus, { bg: string; text: string; label: string }> = {
  active: { bg: "bg-[#E8F8EE]", text: "text-[#168A41]", label: "Active" },
  scheduled: { bg: "bg-[#EBF3FE]", text: "text-[#0E71EB]", label: "Scheduled" },
  ended: { bg: "bg-[#F2F4F7]", text: "text-[#68687B]", label: "Ended" },
  expired: { bg: "bg-[#FEF3C7]", text: "text-[#92400E]", label: "Expired" },
  cancelled: { bg: "bg-[#FEF2F2]", text: "text-[#E02828]", label: "Cancelled" },
};

export function StatusBadge({ status }: { status: MeetingStatus }) {
  const style = STATUS_STYLES[status];
  return (
    <span
      className={clsx(
        "inline-flex items-center rounded-[6px] px-2 py-0.5 text-[11px] font-semibold tracking-tight",
        style.bg,
        style.text
      )}
    >
      {style.label}
    </span>
  );
}
