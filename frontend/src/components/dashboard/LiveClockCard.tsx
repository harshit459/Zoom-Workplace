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
        year: "numeric",
      })
    : "Loading date...";

  return (
    <div className="text-center">
      <div className="tabular-nums text-[36px] font-bold leading-tight tracking-tight text-[#131619]">
        {timeString}
      </div>
      <div className="mt-1 text-[13px] font-normal text-[#68687B]">{dateString}</div>
    </div>
  );
}
