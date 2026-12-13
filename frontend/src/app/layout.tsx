import type { Metadata } from "next";
import "./globals.css";
import { PersistentMeetingHost } from "@/components/meeting-room/PersistentMeetingHost";

export const metadata: Metadata = {
  title: "Zoom Workplace",
  description: "Video conferencing, scheduled meetings, and instant collaboration.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-white font-sans text-[#131619] antialiased">
        {children}
        <PersistentMeetingHost />
      </body>
    </html>
  );
}
