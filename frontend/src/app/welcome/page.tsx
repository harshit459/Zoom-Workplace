"use client";

import Link from "next/link";
import { Globe } from "lucide-react";

export default function WelcomePage() {
  return (
    <div className="flex min-h-[100dvh] flex-col justify-between bg-white px-5 py-6 text-[#131619]">
      {/* Subtle Top Banner */}
      <div className="mx-auto w-full max-w-[420px]">
        <div className="rounded-[12px] bg-[#F2F6FC] px-4 py-3.5 text-left">
          <p className="text-[14px] font-medium text-[#131619]">
            Welcome to Zoom Workplace
          </p>
          <p className="mt-0.5 text-[12.5px] leading-snug text-[#4B5563]">
            Sign in to sync your meetings across devices, or continue directly as a guest.
          </p>
        </div>
      </div>

      {/* Centered Brand Wordmark & Actions */}
      <div className="mx-auto flex w-full max-w-[360px] flex-col items-center py-8">
        <div className="mb-12 flex flex-col items-center text-center">
          <span
            className="text-[48px] font-bold tracking-[-0.03em] text-[#0B5CFF] leading-none"
            style={{ fontFamily: '"Trebuchet MS", "Segoe UI", "Inter", system-ui, sans-serif' }}
          >
            zoom
          </span>
          <span className="mt-1 text-[44px] font-bold tracking-[-0.025em] text-[#0B1D39] leading-none">
            Workplace
          </span>
        </div>

        <div className="flex w-full flex-col gap-3">
          <Link
            href="/login"
            className="flex h-[48px] w-full items-center justify-center rounded-[12px] bg-[#0B5CFF] text-[15px] font-medium text-white shadow-[0_1px_2px_rgba(11,92,255,0.25)] transition-colors hover:bg-[#094DD6] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0B5CFF] focus-visible:ring-offset-2"
          >
            Sign In
          </Link>

          <Link
            href="/signup"
            className="flex h-[48px] w-full items-center justify-center rounded-[12px] border border-[#D1D5DB] bg-white text-[15px] font-medium text-[#131619] transition-colors hover:bg-[#F4F5F7] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0B5CFF] focus-visible:ring-offset-2"
          >
            Sign Up
          </Link>

          <Link
            href="/"
            className="flex h-[48px] w-full items-center justify-center rounded-[12px] border border-[#D1D5DB] bg-white text-[15px] font-medium text-[#131619] transition-colors hover:bg-[#F4F5F7] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#0B5CFF] focus-visible:ring-offset-2"
          >
            Continue as Guest
          </Link>
        </div>

        <Link
          href="/join"
          className="mt-5 text-[13.5px] font-medium text-[#0B5CFF] hover:underline"
        >
          Join Meeting
        </Link>
      </div>

      {/* Footer */}
      <footer className="mx-auto flex w-full max-w-[360px] items-center justify-center gap-4 pb-2 text-[12.5px] text-[#6E7680]">
        <Link href="/" className="hover:text-[#131619] hover:underline">
          Home
        </Link>
        <span className="h-3.5 w-[1px] bg-[#E5E7EB]" aria-hidden="true" />
        <span className="inline-flex items-center gap-1.5">
          <Globe className="h-3.5 w-3.5" aria-hidden="true" />
          <span>English</span>
        </span>
      </footer>
    </div>
  );
}
