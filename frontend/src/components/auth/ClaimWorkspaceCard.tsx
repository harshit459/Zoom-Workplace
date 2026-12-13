"use client";

import { useState } from "react";
import { Check, FolderInput } from "lucide-react";
import { ApiClientError, claimWorkspace } from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import { Button } from "@/components/ui/Button";

export function ClaimWorkspaceCard() {
  const { notifyMeetingsChanged } = useAuth();
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [resultMessage, setResultMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleClaim = async () => {
    if (!confirmed) return;
    setBusy(true);
    setError(null);
    setResultMessage(null);
    try {
      const res = await claimWorkspace(true);
      if (res.claimed_count === 0) {
        setResultMessage("No guest meetings were found in this browser to import.");
      } else {
        setResultMessage(
          `Imported ${res.claimed_count} meeting${res.claimed_count === 1 ? "" : "s"} into your account.`
        );
        notifyMeetingsChanged();
      }
      setConfirmed(false);
    } catch (err) {
      setError(
        err instanceof ApiClientError
          ? err.message
          : "Unable to import guest meetings right now."
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-[10px] border border-[#E5E7EB] bg-[#F7F8FA] p-4 space-y-3">
      <div className="flex items-start gap-2.5">
        <FolderInput className="mt-0.5 h-4 w-4 shrink-0 text-[#0B5CFF]" />
        <div className="min-w-0">
          <h4 className="text-[13px] font-semibold text-[#131619]">
            Import guest meetings from this browser
          </h4>
          <p className="mt-0.5 text-[12px] leading-relaxed text-[#6E7680]">
            Transfer meetings created as a guest in this browser into your signed-in account. Old guest host links will be revoked for security.
          </p>
        </div>
      </div>

      <label className="flex cursor-pointer items-start gap-2 text-[12px] text-[#374151]">
        <input
          type="checkbox"
          checked={confirmed}
          onChange={(e) => setConfirmed(e.target.checked)}
          className="mt-0.5 h-4 w-4 accent-[#0B5CFF]"
        />
        <span>I confirm I want to move this browser&apos;s guest meetings into my account.</span>
      </label>

      {error && (
        <p role="alert" className="text-[12px] font-medium text-[#E02828]">
          {error}
        </p>
      )}
      {resultMessage && (
        <p className="flex items-center gap-1.5 text-[12px] font-medium text-[#15803D]">
          <Check className="h-3.5 w-3.5 shrink-0" />
          <span>{resultMessage}</span>
        </p>
      )}

      <div>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={!confirmed || busy}
          onClick={handleClaim}
        >
          {busy ? "Importing…" : "Import guest meetings"}
        </Button>
      </div>
    </div>
  );
}
