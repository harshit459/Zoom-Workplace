/** Centralized localStorage / sessionStorage helpers. Never log or expose host secrets. */

import type { JoinMeetingResponse } from "@/types/meeting";

const HOST_SECRET_PREFIX = "zoom_clone_host_secret_";
const WORKSPACE_KEY = "zoom_clone_workspace_key";
const DISPLAY_NAME_KEY = "zoom_clone_display_name";
const TAB_DISPLAY_NAME_KEY = "zoom_clone_tab_display_name";
const CLIENT_SESSION_KEY = "zoom_clone_client_session_id";
const JOIN_SESSION_PREFIX = "zoom_clone_join_session_";
const REJOIN_PREFIX = "zoom_clone_rejoin_";
const TAB_CHANNEL_NAME = "velomeet_tab_session";
const DEFAULT_TAB_GUARD_TIMEOUT_MS = 250;

/** In-memory fallback used only when sessionStorage is blocked, so the ID stays stable per tab. */
let memoryClientSessionId: string | null = null;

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
    if (!memoryClientSessionId) {
      memoryClientSessionId = generateCryptoId();
    }
    return memoryClientSessionId;
  }
}

function removeSessionKeysWithPrefix(prefix: string): void {
  if (typeof window === "undefined") return;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.sessionStorage.length; i++) {
      const k = window.sessionStorage.key(i);
      if (k && k.startsWith(prefix)) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach((k) => window.sessionStorage.removeItem(k));
  } catch {
    // Ignore
  }
}

export function clearAllJoinSessions(): void {
  removeSessionKeysWithPrefix(JOIN_SESSION_PREFIX);
}

/** Drop every rejoin credential held by this tab (they belong to the previous client_session_id). */
export function clearAllRejoinTokens(): void {
  removeSessionKeysWithPrefix(REJOIN_PREFIX);
}

/**
 * Replace this tab's client_session_id with a fresh cryptographic ID and drop any join sessions
 * and rejoin credentials tied to the old ID (e.g. ones cloned from another tab).
 */
export function rotateClientSessionId(): string {
  const freshId = generateCryptoId();
  memoryClientSessionId = freshId;
  if (typeof window !== "undefined") {
    try {
      window.sessionStorage.setItem(CLIENT_SESSION_KEY, freshId);
    } catch {
      // sessionStorage blocked: in-memory fallback above keeps the ID stable for this tab
    }
  }
  clearAllJoinSessions();
  clearAllRejoinTokens();
  return freshId;
}

interface StoredRejoinCredential {
  clientSessionId: string;
  token: string;
}

/** Persist the server-issued rejoin credential for (meeting, client_session_id) in this tab. */
export function saveRejoinToken(meetingCode: string, clientSessionId: string, token: string): void {
  if (typeof window === "undefined") return;
  try {
    const value: StoredRejoinCredential = { clientSessionId, token };
    window.sessionStorage.setItem(`${REJOIN_PREFIX}${normalizeCode(meetingCode)}`, JSON.stringify(value));
  } catch {
    // Ignore
  }
}

/** Return the rejoin credential only if it was issued for the given client_session_id. */
export function getRejoinToken(meetingCode: string, clientSessionId: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.sessionStorage.getItem(`${REJOIN_PREFIX}${normalizeCode(meetingCode)}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredRejoinCredential>;
    if (parsed.clientSessionId !== clientSessionId || typeof parsed.token !== "string") {
      return null;
    }
    return parsed.token;
  } catch {
    return null;
  }
}

export interface TabSessionGuardHandle {
  ready: Promise<string>;
  cleanup: () => void;
}

/**
 * Asynchronous BroadcastChannel collision-detection handshake.
 *
 * Resolves `ready` only after checking whether another live tab owns the current
 * `client_session_id`. Rules:
 * - A tab announces `WHO_HAS` for its ID and waits `timeoutMs` before settling.
 * - A settled tab owns its ID permanently and answers `WHO_HAS` with `IN_USE`; it never
 *   surrenders its ID, whatever other tabs send.
 * - An unsettled tab that hears `IN_USE` for its ID mints a fresh ID (it is the clone).
 * - Two unsettled tabs with the same ID (simultaneous duplication) tie-break on their
 *   random runtime tab IDs: the larger one yields.
 * - Without BroadcastChannel no detection is possible, so the guard fails safe: it mints a
 *   fresh ID and drops cloned join sessions instead of silently reusing a possibly cloned ID.
 */
export function ensureUniqueTabSession(options?: {
  timeoutMs?: number;
  onCollision?: (newSessionId: string) => void;
}): TabSessionGuardHandle {
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TAB_GUARD_TIMEOUT_MS;
  let currentSessionId = getOrCreateClientSessionId();

  if (typeof window === "undefined") {
    return { ready: Promise.resolve(currentSessionId), cleanup: () => {} };
  }

  if (typeof BroadcastChannel === "undefined") {
    console.warn(
      "BroadcastChannel is unavailable; duplicate-tab detection cannot run. Using a fresh session identity for this tab."
    );
    return { ready: Promise.resolve(rotateClientSessionId()), cleanup: () => {} };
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
    if (settled) return; // A settled tab owns its identity and never surrenders it.
    const freshId = rotateClientSessionId();
    currentSessionId = freshId;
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
    } else if (data.type === "IN_USE" && data.sessionId === currentSessionId && !settled) {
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
