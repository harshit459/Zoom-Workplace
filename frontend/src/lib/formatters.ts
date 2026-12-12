/** Formatting helpers for meeting codes, invite links, and UTC-to-local dates. */

export function formatMeetingCode(code: string): string {
  const digits = code.replace(/\D/g, "");
  if (digits.length === 10) {
    return `${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6)}`;
  }
  if (digits.length === 11) {
    return `${digits.slice(0, 3)} ${digits.slice(3, 7)} ${digits.slice(7)}`;
  }
  return code;
}

export function extractIdentifier(rawInput: string): string {
  const trimmed = rawInput.trim();
  if (!trimmed) return "";
  try {
    if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
      const url = new URL(trimmed);
      const parts = url.pathname.split("/").filter(Boolean);
      const joinIdx = parts.findIndex((p) => p === "join");
      if (joinIdx !== -1 && parts[joinIdx + 1]) {
        return parts[joinIdx + 1];
      }
      return parts[parts.length - 1] ?? trimmed;
    }
  } catch {
    // Not a full URL; fall through
  }
  return trimmed.replace(/[\s-]/g, "");
}

export function formatLocalTime(isoUtc: string | null): string {
  if (!isoUtc) return "";
  const date = new Date(isoUtc);
  return date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function formatLocalDateTime(isoUtc: string | null): string {
  if (!isoUtc) return "—";
  const date = new Date(isoUtc);
  return date.toLocaleString([], {
    weekday: "short",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

export function formatTimeRange(isoUtc: string | null, durationMinutes: number): string {
  if (!isoUtc) return `${durationMinutes} min`;
  const start = new Date(isoUtc);
  const end = new Date(start.getTime() + durationMinutes * 60_000);
  const s = start.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const e = end.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return `${s} – ${e}`;
}

export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "G";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}
