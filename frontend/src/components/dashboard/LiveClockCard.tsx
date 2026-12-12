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
    ? now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
    : "--:--";
  const dateString = now
    ? now.toLocaleDateString([], {
        weekday: "long",
        month: "long",
        day: "numeric",
      })
    : "Loading date...";

  return (
    <div className="text-center">
      <div className="tabular-nums text-[40px] font-semibold leading-[44px] tracking-[-0.02em] text-[#1D1F23]">
        {timeString}
      </div>
      <div className="mt-[8px] text-[14px] font-normal leading-[20px] text-[#6E7680]">
        {dateString}
      </div>
    </div>
  );
}
