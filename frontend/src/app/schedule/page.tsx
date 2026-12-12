"use client";

import { useRouter } from "next/navigation";
import { AppShell } from "@/components/layout/AppShell";
import { ScheduleForm } from "@/components/dashboard/ScheduleModal";

export default function SchedulePage() {
  const router = useRouter();

  return (
    <AppShell>
      <div className="mx-auto max-w-[560px] px-4 py-8 md:py-12">
        <h1 className="mb-1 text-[22px] font-semibold text-[#131619]">Schedule Meeting</h1>
        <p className="mb-6 text-[13px] text-[#68687B]">
          Set a topic, date, time, and duration. Your local time is automatically converted to UTC.
        </p>
        <div className="rounded-[16px] border border-[#E5E7EB] bg-white p-6 shadow-[0_2px_8px_rgba(0,0,0,0.03)]">
          <ScheduleForm onCancel={() => router.push("/meetings")} />
        </div>
      </div>
    </AppShell>
  );
}
