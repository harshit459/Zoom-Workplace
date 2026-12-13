"use client";

import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { MeetingRoom } from "@/components/meeting-room/MeetingRoom";

function extractRoomCode(pathname: string | null): string | null {
  if (!pathname) return null;
  const match = pathname.match(/^\/room\/([^/]+)/);
  return match ? decodeURIComponent(match[1]) : null;
}

/**
 * Keeps an active MeetingRoom mounted across AppShell route changes so navigating
 * via the sidebar minimizes the live meeting into a floating Picture-in-Picture
 * window instead of disconnecting WebSocket or LiveKit media.
 */
export function PersistentMeetingHost() {
  const pathname = usePathname();
  const routeRoomCode = extractRoomCode(pathname);
  const [activeRoomCode, setActiveRoomCode] = useState<string | null>(routeRoomCode);

  useEffect(() => {
    if (routeRoomCode) {
      setActiveRoomCode(routeRoomCode);
    }
  }, [routeRoomCode]);

  if (!activeRoomCode) return null;

  const isMinimized = routeRoomCode !== activeRoomCode;

  return (
    <MeetingRoom
      key={activeRoomCode}
      meetingCode={activeRoomCode}
      minimized={isMinimized}
      onMeetingClosed={() => setActiveRoomCode(null)}
    />
  );
}
