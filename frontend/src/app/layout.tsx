import type { Metadata } from "next";
import "./globals.css";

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
      </body>
    </html>
  );
}
