/** Centralized localStorage / sessionStorage helpers. Never log or expose host secrets. */

import type { JoinMeetingResponse } from "@/types/meeting";

const HOST_SECRET_PREFIX = "zoom_clone_host_secret_";
const WORKSPACE_KEY = "zoom_clone_workspace_key";
const DISPLAY_NAME_KEY = "zoom_clone_display_name";
const TAB_DISPLAY_NAME_KEY = "zoom_clone_tab_display_name";
const CLIENT_SESSION_KEY = "zoom_clone_client_session_id";
const JOIN_SESSION_PREFIX = "zoom_clone_join_session_";
const TAB_CHANNEL_NAME = "velomeet_tab_session";

export class WorkspaceStorageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkspaceStorageError";
  }
}

function generateCryptoId(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }
  throw new WorkspaceStorageError(
    "Secure random ID generation (Web Crypto API) is unavailable in this browser."
  );
}

export function getOrCreateWorkspaceKey(): string {
  if (typeof window === "undefined") {
    throw new WorkspaceStorageError("Workspace key cannot be accessed during server rendering.");
  }
  if (typeof crypto === "undefined" || typeof crypto.getRandomValues !== "function") {
    throw new WorkspaceStorageError(
      "Secure random generation is unavailable in this browser. Workspace features are disabled."
    );
  }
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
    throw new WorkspaceStorageError(
      "Browser localStorage is unavailable or blocked. Enable site storage to create or view workspace meetings."
    );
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
    const tabVal = window.sessionStorage.getItem(TAB_DISPLAY_NAME_KEY);
    if (tabVal && tabVal.trim()) return tabVal.trim();
    const val = window.localStorage.getItem(DISPLAY_NAME_KEY);
    return val && val.trim() ? val.trim() : "Guest";
  } catch {
    return "Guest";
  }
}

export function setStoredDisplayName(name: string, scope: "global" | "tab" = "global"): string {
  const cleaned = name.trim().slice(0, 60) || "Guest";
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(TAB_DISPLAY_NAME_KEY, cleaned);
      if (scope === "global") {
        window.localStorage.setItem(DISPLAY_NAME_KEY, cleaned);
      }
    } catch {
      // Ignore
    }
  }
  return cleaned;
}

export function getOrCreateClientSessionId(): string {
  if (typeof window === "undefined") {
    throw new WorkspaceStorageError("Client session ID is unavailable during server rendering.");
  }
  try {
    const existing = window.sessionStorage.getItem(CLIENT_SESSION_KEY);
    if (existing && existing.length >= 8) {
      return existing;
    }
    const generated = generateCryptoId();
    window.sessionStorage.setItem(CLIENT_SESSION_KEY, generated);
    return generated;
  } catch (err) {
    if (err instanceof WorkspaceStorageError) throw err;
    return generateCryptoId();
  }
}

export function clearAllJoinSessions(): void {
  if (typeof window === "undefined") return;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.sessionStorage.length; i++) {
      const k = window.sessionStorage.key(i);
      if (k && k.startsWith(JOIN_SESSION_PREFIX)) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach((k) => window.sessionStorage.removeItem(k));
  } catch {
    // Ignore
  }
}

export interface TabSessionGuardHandle {
  ready: Promise<string>;
  cleanup: () => void;
}

/**
 * Asynchronous BroadcastChannel collision-detection handshake.
 * Resolves `ready` only after checking whether another active tab owns the
 * current `client_session_id` (handling rapid simultaneous duplicate-tab creation).
 */
export function ensureUniqueTabSession(options?: {
  timeoutMs?: number;
  onCollision?: (newSessionId: string) => void;
}): TabSessionGuardHandle {
  const timeoutMs = options?.timeoutMs ?? 80;
  let currentSessionId = getOrCreateClientSessionId();

  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") {
    return {
      ready: Promise.resolve(currentSessionId),
      cleanup: () => {},
    };
  }

  const runtimeTabId = generateCryptoId();
  const channel = new BroadcastChannel(TAB_CHANNEL_NAME);
  let settled = false;
  let closed = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let resolveReady!: (id: string) => void;

  const ready = new Promise<string>((resolve) => {
    resolveReady = resolve;
  });

  const settle = (id: string) => {
    if (settled) return;
    settled = true;
    if (timer) {
      clearTimeout(timer);
      timer = null;
    }
    resolveReady(id);
  };

  const replaceSessionId = () => {
    const freshId = generateCryptoId();
    currentSessionId = freshId;
    try {
      window.sessionStorage.setItem(CLIENT_SESSION_KEY, freshId);
    } catch {
      // Ignore
    }
    clearAllJoinSessions();
    options?.onCollision?.(freshId);
    settle(freshId);
  };

  channel.onmessage = (evt: MessageEvent) => {
    if (closed) return;
    const data = evt.data as
      | { type?: string; sessionId?: string; tabId?: string }
      | undefined;
    if (!data || !data.tabId || data.tabId === runtimeTabId) return;

    if (data.type === "WHO_HAS" && data.sessionId === currentSessionId) {
      // Tie-breaker for simultaneous duplicate tabs: if we haven't settled yet and our tabId is
      // lexicographically larger, yield and mint a fresh ID; otherwise claim ownership with IN_USE.
      if (!settled && data.tabId < runtimeTabId) {
        replaceSessionId();
      } else {
        channel.postMessage({
          type: "IN_USE",
          sessionId: currentSessionId,
          tabId: runtimeTabId,
        });
      }
    } else if (data.type === "IN_USE" && data.sessionId === currentSessionId) {
      replaceSessionId();
    }
  };

  timer = setTimeout(() => {
    settle(currentSessionId);
  }, timeoutMs);

  channel.postMessage({
    type: "WHO_HAS",
    sessionId: currentSessionId,
    tabId: runtimeTabId,
  });

  return {
    ready,
    cleanup: () => {
      closed = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      channel.close();
    },
  };
}

export function initTabSessionGuard(
  onCollision?: (newSessionId: string) => void
): () => void {
  return ensureUniqueTabSession({ onCollision }).cleanup;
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
