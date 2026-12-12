"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ApiClientError, lookupMeeting } from "@/lib/api";
import { extractIdentifier } from "@/lib/formatters";
import { Button } from "@/components/ui/Button";
import { Dialog } from "@/components/ui/Dialog";
import { Input } from "@/components/ui/Input";

interface JoinModalProps {
  open: boolean;
  onClose: () => void;
}

export function JoinModal({ open, onClose }: JoinModalProps) {
  const router = useRouter();
  const [identifierInput, setIdentifierInput] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const cleaned = extractIdentifier(identifierInput);
  const canSubmit = cleaned.length > 0 && !submitting;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cleaned) return;
    setSubmitting(true);
    setError(null);
    try {
      await lookupMeeting(cleaned);
      onClose();
      router.push(`/join/${encodeURIComponent(cleaned)}`);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setError(err.message);
      } else {
        setError("Unable to validate meeting. Please try again.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} title="Join Meeting" maxWidthClass="max-w-[420px]">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label className="mb-2 block text-[14px] font-medium text-[#131619]">
            Meeting ID or Invitation Link
          </label>
          <Input
            value={identifierInput}
            onChange={(e) => {
              setIdentifierInput(e.target.value);
              if (error) setError(null);
            }}
            placeholder="Enter Meeting ID or Invitation Link"
            autoFocus
          />
        </div>

        {error && (
          <div className="rounded-[10px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-[13px] text-[#991B1B]">
            {error}
          </div>
        )}

        <div className="flex justify-end gap-2.5 pt-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={!canSubmit}>
            {submitting ? "Checking..." : "Join"}
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
