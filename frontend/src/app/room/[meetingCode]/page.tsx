import { use } from "react";
import { MeetingRoom } from "@/components/meeting-room/MeetingRoom";

export default function RoomPage({
  params,
}: {
  params: Promise<{ meetingCode: string }>;
}) {
  const { meetingCode } = use(params);
  return <MeetingRoom meetingCode={decodeURIComponent(meetingCode)} />;
}
