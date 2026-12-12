/** Centralized localStorage / sessionStorage helpers. Never log or expose host secrets. */

import type { JoinMeetingResponse } from "@/types/meeting";

const HOST_SECRET_PREFIX = "zoom_clone_host_secret_";
const WORKSPACE_KEY = "zoom_clone_workspace_key";
const DISPLAY_NAME_KEY = "zoom_clone_display_name";
const TAB_DISPLAY_NAME_KEY = "zoom_clone_tab_display_name";
const CLIENT_SESSION_KEY = "zoom_clone_client_session_id";
const JOIN_SESSION_PREFIX = "zoom_clone_join_session_";
const REJOIN_PREFIX = "zoom_clone_rejoin_";
const PENDING_JOIN_PREFIX = "zoom_clone_pending_join_";
const TAB_WORKSPACE_KEY = "zoom_clone_tab_workspace_key";
const TAB_CHANNEL_NAME = "velomeet_tab_session";
const DEFAULT_TAB_GUARD_TIMEOUT_MS = 250;

/** In-memory fallback used only when sessionStorage is blocked, so the ID stays stable per tab. */
let memoryClientSessionId: string | null = null;
/** In-memory fallbacks used only when browser storage is blocked. */
let memoryWorkspaceKey: string | null = null;
const memoryPendingJoins = new Map<string, PendingJoinAttempt>();

interface PendingJoinAttempt {
  clientSessionId: string;
  attemptId: string;
  initialJoinSecret: string;
}

function randomHex(byteLength: number): string {
  if (typeof crypto === "undefined" || typeof crypto.getRandomValues !== "function") {
    throw new WorkspaceStorageError(
      "Secure random generation (Web Crypto API) is unavailable in this browser."
    );
  }
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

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

/**
 * Browser-profile key sent as X-Workspace-Key on every join (the server requires it).
 *
 * It identifies a browser profile, NOT a person: private windows, other browsers and cleared
 * site data produce a different key. When localStorage is blocked it falls back to a tab-scoped
 * key (sessionStorage) and finally to an in-memory key, so joining still works.
 */
export function getWorkspaceKeyForJoin(): string {
  try {
    return getOrCreateWorkspaceKey();
  } catch {
    // localStorage blocked: fall through to weaker, tab-scoped fallbacks.
  }
  try {
    const existing = window.sessionStorage.getItem(TAB_WORKSPACE_KEY);
    if (existing && existing.length >= 16) return existing;
    const key = randomHex(24);
    window.sessionStorage.setItem(TAB_WORKSPACE_KEY, key);
    return key;
  } catch (err) {
    if (err instanceof WorkspaceStorageError) throw err;
  }
  if (!memoryWorkspaceKey) memoryWorkspaceKey = randomHex(24);
  return memoryWorkspaceKey;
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

export function getGlobalDisplayName(): string {
  if (typeof window === "undefined") return "Guest";
  try {
    const val = window.localStorage.getItem(DISPLAY_NAME_KEY);
    if (val && val.trim()) return val.trim();
    const tabVal = window.sessionStorage.getItem(TAB_DISPLAY_NAME_KEY);
    return tabVal && tabVal.trim() ? tabVal.trim() : "Guest";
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
  clearAllPendingJoins();
  return freshId;
}

/** Drop every pending join attempt (attempt ID + initial join secret) held by this tab. */
export function clearAllPendingJoins(): void {
  memoryPendingJoins.clear();
  removeSessionKeysWithPrefix(PENDING_JOIN_PREFIX);
}

/**
 * Return this tab's pending join attempt for (meeting, client_session_id), creating one if needed.
 *
 * The attempt ID and the initial join secret are reused verbatim by every retry of the same
 * attempt (e.g. after a lost response or a page reload), so the server returns the identical
 * result instead of rotating credentials again. They live only in tab-scoped storage, are never
 * put in URLs or logs, are cleared on duplicate-tab collision (cloned tabs must not share them)
 * and are cleared once the join succeeds.
 */
export function getOrCreatePendingJoin(
  meetingCode: string,
  clientSessionId: string
): { attemptId: string; initialJoinSecret: string } {
  const storageKey = `${PENDING_JOIN_PREFIX}${normalizeCode(meetingCode)}`;
  const matches = (p: Partial<PendingJoinAttempt> | null | undefined): p is PendingJoinAttempt =>
    !!p &&
    p.clientSessionId === clientSessionId &&
    typeof p.attemptId === "string" &&
    typeof p.initialJoinSecret === "string";

  let stored: Partial<PendingJoinAttempt> | null = null;
  let storageUsable = true;
  try {
    const raw = window.sessionStorage.getItem(storageKey);
    stored = raw ? (JSON.parse(raw) as Partial<PendingJoinAttempt>) : null;
  } catch {
    storageUsable = false;
    stored = memoryPendingJoins.get(storageKey) ?? null;
  }
  if (matches(stored)) {
    return { attemptId: stored.attemptId, initialJoinSecret: stored.initialJoinSecret };
  }

  const fresh: PendingJoinAttempt = {
    clientSessionId,
    attemptId: randomHex(16),
    initialJoinSecret: randomHex(32),
  };
  if (storageUsable) {
    try {
      window.sessionStorage.setItem(storageKey, JSON.stringify(fresh));
    } catch {
      memoryPendingJoins.set(storageKey, fresh);
    }
  } else {
    memoryPendingJoins.set(storageKey, fresh);
  }
  return { attemptId: fresh.attemptId, initialJoinSecret: fresh.initialJoinSecret };
}

/** Forget the pending attempt after a definitive answer (success or a terminal error). */
export function clearPendingJoin(meetingCode: string): void {
  const storageKey = `${PENDING_JOIN_PREFIX}${normalizeCode(meetingCode)}`;
  memoryPendingJoins.delete(storageKey);
  try {
    window.sessionStorage.removeItem(storageKey);
  } catch {
    // Ignore
  }
}

/** Proof fields for a join request: rejoin credential (if any) plus the pending attempt. */
export function getJoinProof(
  meetingCode: string,
  clientSessionId: string
): { rejoin_token: string | null; join_attempt_id: string; initial_join_secret: string } {
  const pending = getOrCreatePendingJoin(meetingCode, clientSessionId);
  return {
    rejoin_token: getRejoinToken(meetingCode, clientSessionId),
    join_attempt_id: pending.attemptId,
    initial_join_secret: pending.initialJoinSecret,
  };
}

/** Record a successful join: keep the newly rotated rejoin credential, close the attempt. */
export function recordJoinSuccess(meetingCode: string, clientSessionId: string, rejoinToken: string): void {
  saveRejoinToken(meetingCode, clientSessionId, rejoinToken);
  clearPendingJoin(meetingCode);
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
