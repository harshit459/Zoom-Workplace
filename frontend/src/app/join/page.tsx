"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ApiClientError, lookupMeeting } from "@/lib/api";
import { extractIdentifier } from "@/lib/formatters";
import { AppShell } from "@/components/layout/AppShell";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";

export default function JoinPage() {
  const router = useRouter();
  const [identifierInput, setIdentifierInput] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cleaned = extractIdentifier(identifierInput);
  const isReady = cleaned.length > 0 && !submitting;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cleaned) return;
    setSubmitting(true);
    setError(null);
    try {
      await lookupMeeting(cleaned);
      router.push(`/join/${encodeURIComponent(cleaned)}`);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
      } else {
        setError("Unable to reach the meeting server.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AppShell>
      <div className="flex min-h-[calc(100vh-120px)] flex-col items-center justify-center px-6 py-10">
        <h1 className="mb-7 hidden text-center text-[24px] font-semibold text-[#131619] sm:block">
          Join Meeting
        </h1>

        <form onSubmit={handleSubmit} className="w-full max-w-[360px] space-y-4">
          <div>
            <label
              htmlFor="meeting-id-input"
              className="mb-2.5 block text-[14px] font-medium text-[#131619]"
            >
              Meeting ID or Invitation Link
            </label>
            <Input
              id="meeting-id-input"
              value={identifierInput}
              onChange={(e) => {
                setIdentifierInput(e.target.value);
                if (error) setError(null);
              }}
              placeholder="Enter Meeting ID or Invitation Link"
              autoFocus
            />
          </div>

          <p className="text-[13px] leading-snug text-[#68687B]">
            By clicking &quot;Join&quot;, you agree to our{" "}
            <span className="text-[#0E71EB] hover:underline cursor-pointer">Terms of Service</span> and{" "}
            <span className="text-[#0E71EB] hover:underline cursor-pointer">Privacy Statement</span>.
          </p>

          {error && (
            <div className="rounded-[12px] border border-[#FECACA] bg-[#FEF2F2] px-3.5 py-2.5 text-[13px] text-[#991B1B]">
              {error}
            </div>
          )}

          <Button type="submit" disabled={!isReady} className="w-full text-[16px]">
            {submitting ? "Validating..." : "Join"}
          </Button>
        </form>
      </div>
    </AppShell>
  );
}
