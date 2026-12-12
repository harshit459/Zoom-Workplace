"use client";

import { useEffect, useState } from "react";

export function LiveClockCard() {
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    setNow(new Date());
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const timeString = now
    ? now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : "--:--";
  const dateString = now
    ? now.toLocaleDateString([], {
        weekday: "long",
        month: "long",
        day: "numeric",
        year: "numeric",
      })
    : "Loading date...";

  return (
    <div className="rounded-t-[12px] border-b border-[#E5E7EB] bg-[#F7F8FA] px-6 py-5">
      <div className="tabular-nums text-[34px] font-semibold leading-tight tracking-tight text-[#131619]">
        {timeString}
      </div>
      <div className="mt-1 text-[13px] font-medium text-[#68687B]">{dateString}</div>
    </div>
  );
}
