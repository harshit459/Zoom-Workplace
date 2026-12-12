/** Centralized localStorage / sessionStorage helpers. Never log or expose host secrets. */

import type { JoinMeetingResponse } from "@/types/meeting";

const HOST_SECRET_PREFIX = "zoom_clone_host_secret_";
const WORKSPACE_KEY = "zoom_clone_workspace_key";
const DISPLAY_NAME_KEY = "zoom_clone_display_name";
const CLIENT_SESSION_KEY = "zoom_clone_client_session_id";
const JOIN_SESSION_PREFIX = "zoom_clone_join_session_";

export function getOrCreateWorkspaceKey(): string {
  if (typeof window === "undefined") return "server-workspace-placeholder";
  try {
    const existing = window.localStorage.getItem(WORKSPACE_KEY);
    if (existing && existing.length >= 16) {
      return existing;
    }
    const bytes = new Uint8Array(24);
    crypto.getRandomValues(bytes);
    const key = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    window.localStorage.setItem(WORKSPACE_KEY, key);
    return key;
  } catch {
    return "fallback-workspace-key-0001";
  }
}

export function normalizeCode(raw: string): string {
  return raw.trim().replace(/[\s-]/g, "");
}

export function getHostSecret(meetingCode: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(`${HOST_SECRET_PREFIX}${normalizeCode(meetingCode)}`);
  } catch {
    return null;
  }
}

export function setHostSecret(meetingCode: string, secret: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(`${HOST_SECRET_PREFIX}${normalizeCode(meetingCode)}`, secret);
  } catch {
    // Ignore storage quota errors
  }
}

export function hasHostSecret(meetingCode: string): boolean {
  return Boolean(getHostSecret(meetingCode));
}

export function getStoredDisplayName(): string {
  if (typeof window === "undefined") return "Guest";
  try {
    const val = window.localStorage.getItem(DISPLAY_NAME_KEY);
    return val && val.trim() ? val.trim() : "Guest";
  } catch {
    return "Guest";
  }
}

export function setStoredDisplayName(name: string): string {
  const cleaned = name.trim().slice(0, 60) || "Guest";
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(DISPLAY_NAME_KEY, cleaned);
    } catch {
      // Ignore
    }
  }
  return cleaned;
}

export function getOrCreateClientSessionId(): string {
  if (typeof window === "undefined") return "server-session-placeholder";
  try {
    const existing = window.sessionStorage.getItem(CLIENT_SESSION_KEY);
    if (existing && existing.length >= 8) {
      return existing;
    }
    const generated =
      typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
        ? crypto.randomUUID()
        : `sess-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    window.sessionStorage.setItem(CLIENT_SESSION_KEY, generated);
    return generated;
  } catch {
    return `sess-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }
}

export function saveJoinSession(meetingCode: string, data: JoinMeetingResponse): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(
      `${JOIN_SESSION_PREFIX}${normalizeCode(meetingCode)}`,
      JSON.stringify(data)
    );
  } catch {
    // Ignore
  }
}

export function getJoinSession(meetingCode: string): JoinMeetingResponse | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(`${JOIN_SESSION_PREFIX}${normalizeCode(meetingCode)}`);
    return raw ? (JSON.parse(raw) as JoinMeetingResponse) : null;
  } catch {
    return null;
  }
}

export function clearJoinSession(meetingCode: string): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(`${JOIN_SESSION_PREFIX}${normalizeCode(meetingCode)}`);
  } catch {
    // Ignore
  }
}
