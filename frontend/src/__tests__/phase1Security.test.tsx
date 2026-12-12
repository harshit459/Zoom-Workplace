import { Suspense } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PreJoinPage from "@/app/join/[identifier]/page";
import { MeetingRoom } from "@/components/meeting-room/MeetingRoom";
import { useMeetingSocket } from "@/hooks/useMeetingSocket";
import * as api from "@/lib/api";
import { ApiClientError } from "@/lib/api";
import {
  ensureUniqueTabSession,
  getJoinSession,
  getOrCreateClientSessionId,
  getRejoinToken,
  saveJoinSession,
  saveRejoinToken,
} from "@/lib/storage";
import type { JoinMeetingResponse, MeetingTerminalReason } from "@/types/meeting";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/join",
}));

const lk = vi.hoisted(() => ({
  livekitArgs: [] as Array<unknown>,
  disconnectRoom: vi.fn(async () => {}),
}));

vi.mock("@/hooks/useLiveKitRoom", () => ({
  useLiveKitRoom: (opts: { livekit: unknown }) => {
    lk.livekitArgs.push(opts.livekit);
    return {
      connectionState: "disconnected",
      isMediaReady: false,
      mediaError: null,
      activeSpeakerIds: new Set<string>(),
      videoTracksByIdentity: new Map(),
      audioTracksByIdentity: new Map(),
      screenShare: null,
      isScreenSharing: false,
      audioDevices: [],
      videoDevices: [],
      selectedAudioDeviceId: "",
      selectedVideoDeviceId: "",
      setMicEnabled: vi.fn(async () => true),
      setCameraEnabled: vi.fn(async () => true),
      switchAudioDevice: vi.fn(async () => true),
      switchVideoDevice: vi.fn(async () => true),
      toggleScreenShare: vi.fn(async () => {}),
      startAudio: vi.fn(async () => {}),
      disconnectRoom: lk.disconnectRoom,
    };
  },
}));

/** BroadcastChannel mock with real-browser semantics: asynchronous, FIFO, recipients fixed at post time. */
class AsyncBroadcastChannel {
  static channels: AsyncBroadcastChannel[] = [];
  onmessage: ((evt: MessageEvent) => void) | null = null;
  closed = false;

  constructor(public name: string) {
    AsyncBroadcastChannel.channels.push(this);
  }

  postMessage(data: unknown) {
    const targets = AsyncBroadcastChannel.channels.filter((c) => c !== this && c.name === this.name);
    for (const target of targets) {
      setTimeout(() => {
        if (!target.closed) target.onmessage?.({ data } as MessageEvent);
      }, 0);
    }
  }

  close() {
    this.closed = true;
    AsyncBroadcastChannel.channels = AsyncBroadcastChannel.channels.filter((c) => c !== this);
  }
}

class MockWebSocket {
  static OPEN = 1;
  static instances: MockWebSocket[] = [];
  readyState = MockWebSocket.OPEN;
  onopen: (() => void) | null = null;
  onmessage: ((e: MessageEvent) => void) | null = null;
  onclose: ((e: CloseEvent) => void) | null = null;
  send = vi.fn();
  close = vi.fn();

  constructor(public url: string) {
    MockWebSocket.instances.push(this);
  }
}

const CODE = "1234567890";

function makeSession(token: string, overrides: Partial<JoinMeetingResponse> = {}): JoinMeetingResponse {
  return {
    meeting: {
      id: "m1",
      meeting_code: CODE,
      invite_token: "inv1",
      invite_url: "http://localhost:3000/join/inv1",
      title: "Test",
      description: null,
      meeting_type: "instant",
      status: "active",
      host_display_name: "Host",
      scheduled_start_at: null,
      duration_minutes: 60,
      started_at: "2026-12-12T00:00:00Z",
      ended_at: null,
      last_activity_at: "2026-12-12T00:00:00Z",
      created_at: "2026-12-12T00:00:00Z",
      participant_count: 1,
    },
    participant: { id: "p1", display_name: "Owner", is_host: false, is_muted: false, is_video_on: true },
    participant_token: token,
    rejoin_token: `rejoin-${token}`,
    livekit: { enabled: true, url: "wss://lk.test", token: `lk-${token}` },
    participants: [],
    ...overrides,
  };
}

function resetBrowserState() {
  window.sessionStorage.clear();
  window.localStorage.clear();
  AsyncBroadcastChannel.channels = [];
  MockWebSocket.instances = [];
  lk.livekitArgs.length = 0;
  lk.disconnectRoom.mockClear();
  vi.stubGlobal("BroadcastChannel", AsyncBroadcastChannel);
  vi.stubGlobal("WebSocket", MockWebSocket);
}

// ---------------------------------------------------------------------------
// Tab guard: settled tabs never surrender; simultaneous tabs resolve safely
// ---------------------------------------------------------------------------

describe("Tab session guard (F2)", () => {
  beforeEach(resetBrowserState);
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("three-tab race: a settled tab never surrenders its identity, both clones get distinct fresh IDs", async () => {
    // Deterministic, increasing runtime tab IDs so clone B (smaller) answers clone C with IN_USE
    // before the owner's IN_USE reaches it: the exact ordering that evicted the owner before.
    let n = 0;
    vi.spyOn(crypto, "randomUUID").mockImplementation(
      () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}` as ReturnType<typeof crypto.randomUUID>
    );

    const ownerId = getOrCreateClientSessionId();
    const ownerCollision = vi.fn();
    const owner = ensureUniqueTabSession({ timeoutMs: 20, onCollision: ownerCollision });
    expect(await owner.ready).toBe(ownerId);

    const cloneBCollision = vi.fn();
    const cloneCCollision = vi.fn();
    const cloneB = ensureUniqueTabSession({ timeoutMs: 100, onCollision: cloneBCollision });
    const cloneC = ensureUniqueTabSession({ timeoutMs: 100, onCollision: cloneCCollision });
    const [idB, idC] = await Promise.all([cloneB.ready, cloneC.ready]);

    // Let any late IN_USE messages drain, then verify the owner kept its identity.
    await new Promise((r) => setTimeout(r, 30));
    expect(ownerCollision).not.toHaveBeenCalled();
    expect(idB).not.toBe(ownerId);
    expect(idC).not.toBe(ownerId);
    expect(idB).not.toBe(idC);
    expect(cloneBCollision).toHaveBeenCalledTimes(1);
    expect(cloneCCollision).toHaveBeenCalledTimes(1);

    owner.cleanup();
    cloneB.cleanup();
    cloneC.cleanup();
  });

  it("ignores IN_USE for its own ID once settled", async () => {
    const id = getOrCreateClientSessionId();
    const onCollision = vi.fn();
    const guard = ensureUniqueTabSession({ timeoutMs: 10, onCollision });
    await guard.ready;

    const rogue = new AsyncBroadcastChannel("velomeet_tab_session");
    rogue.postMessage({ type: "IN_USE", sessionId: id, tabId: "rogue-tab" });
    await new Promise((r) => setTimeout(r, 20));

    expect(onCollision).not.toHaveBeenCalled();
    expect(getOrCreateClientSessionId()).toBe(id);
    rogue.close();
    guard.cleanup();
  });

  it("drops cloned rejoin credentials together with cloned join sessions on collision", async () => {
    const clonedId = getOrCreateClientSessionId();
    const owner = ensureUniqueTabSession({ timeoutMs: 10 });
    await owner.ready;

    saveJoinSession(CODE, makeSession("cloned"));
    saveRejoinToken(CODE, clonedId, "cloned-rejoin");

    const clone = ensureUniqueTabSession({ timeoutMs: 100 });
    const freshId = await clone.ready;

    expect(freshId).not.toBe(clonedId);
    expect(getJoinSession(CODE)).toBeNull();
    expect(getRejoinToken(CODE, clonedId)).toBeNull();
    owner.cleanup();
    clone.cleanup();
  });

  it("fails safe without BroadcastChannel by minting a fresh identity and dropping cloned sessions", async () => {
    const clonedId = getOrCreateClientSessionId();
    saveJoinSession(CODE, makeSession("cloned"));
    vi.stubGlobal("BroadcastChannel", undefined);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const guard = ensureUniqueTabSession();
    const id = await guard.ready;

    expect(id).not.toBe(clonedId);
    expect(getJoinSession(CODE)).toBeNull();
    expect(warn).toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// MeetingRoom: no connection before the guard resolves (F1)
// ---------------------------------------------------------------------------

describe("MeetingRoom duplicate-tab gating (F1)", () => {
  beforeEach(resetBrowserState);
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("a duplicated room tab never connects the WebSocket or LiveKit with cloned credentials", async () => {
    // Original tab is live and owns the identity.
    getOrCreateClientSessionId();
    const owner = ensureUniqueTabSession({ timeoutMs: 10 });
    await owner.ready;

    // Duplicate tab starts with the cloned sessionStorage (join session + rejoin credential).
    saveJoinSession(CODE, makeSession("cloned-token"));

    render(<MeetingRoom meetingCode={CODE} />);

    expect(await screen.findByText("Pre-Join Required", {}, { timeout: 2000 })).toBeTruthy();
    expect(MockWebSocket.instances).toHaveLength(0);
    expect(lk.livekitArgs.every((arg) => arg === null)).toBe(true);
    expect(getJoinSession(CODE)).toBeNull();
    owner.cleanup();
  });

  it("does not connect before the guard resolves, then authenticates via the first frame (no token in URL)", async () => {
    getOrCreateClientSessionId();
    saveJoinSession(CODE, makeSession("tok-own"));

    render(<MeetingRoom meetingCode={CODE} />);

    // Guard still pending: nothing may connect yet.
    expect(MockWebSocket.instances).toHaveLength(0);
    expect(lk.livekitArgs.every((arg) => arg === null)).toBe(true);

    await waitFor(() => expect(MockWebSocket.instances).toHaveLength(1), { timeout: 2000 });
    const ws = MockWebSocket.instances[0];
    expect(ws.url).not.toContain("token");
    expect(ws.url).not.toContain("client_session_id");
    expect(ws.url.endsWith(`/ws/meetings/${CODE}`)).toBe(true);

    act(() => {
      ws.onopen?.();
    });
    const firstFrame = JSON.parse(ws.send.mock.calls[0][0] as string);
    expect(firstFrame.type).toBe("auth");
    expect(firstFrame.payload.token).toBe("tok-own");
    expect(lk.livekitArgs.some((arg) => arg !== null)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// useMeetingSocket: rejoin credential & session release (S2)
// ---------------------------------------------------------------------------

function SocketHarness({
  session,
  onTerminal,
}: {
  session: JoinMeetingResponse | null;
  onTerminal: (r: MeetingTerminalReason) => void;
}) {
  useMeetingSocket({
    meetingCode: CODE,
    session,
    getLatestMediaPrefs: () => ({ isMuted: false, isVideoOn: true }),
    onRoomState: () => {},
    onParticipantJoined: () => {},
    onParticipantUpdated: () => {},
    onParticipantLeft: () => {},
    onForceMute: () => {},
    onTerminalState: onTerminal,
    onSessionRefreshed: () => {},
  });
  return null;
}

describe("useMeetingSocket rejoin credential (S2)", () => {
  beforeEach(() => {
    resetBrowserState();
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("presents the stored rejoin token on reconnect and stores a newly issued one", async () => {
    const sessionId = getOrCreateClientSessionId();
    saveRejoinToken(CODE, sessionId, "rejoin-1");
    const joinSpy = vi
      .spyOn(api, "joinMeeting")
      .mockResolvedValue(makeSession("tok-2", { rejoin_token: "rejoin-2" }));

    render(<SocketHarness session={makeSession("tok-1")} onTerminal={() => {}} />);
    act(() => {
      MockWebSocket.instances[0].onclose?.({ code: 1006 } as CloseEvent);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });

    expect(joinSpy).toHaveBeenCalledTimes(1);
    expect(joinSpy.mock.calls[0][1].rejoin_token).toBe("rejoin-1");
    expect(joinSpy.mock.calls[0][1].client_session_id).toBe(sessionId);
    expect(getRejoinToken(CODE, sessionId)).toBe("rejoin-2");
  });

  it("treats PARTICIPANT_SESSION_CONFLICT on reconnect as terminal and never retries blindly", async () => {
    const joinSpy = vi
      .spyOn(api, "joinMeeting")
      .mockRejectedValue(new ApiClientError(409, "PARTICIPANT_SESSION_CONFLICT", "conflict"));
    const onTerminal = vi.fn();

    render(<SocketHarness session={makeSession("tok-1")} onTerminal={onTerminal} />);
    act(() => {
      MockWebSocket.instances[0].onclose?.({ code: 1006 } as CloseEvent);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30000);
    });

    expect(joinSpy).toHaveBeenCalledTimes(1);
    expect(onTerminal).toHaveBeenCalledWith("unauthorized");
    expect(MockWebSocket.instances).toHaveLength(1);
  });

  it("closes the socket and abandons reconnects when the session is cleared", async () => {
    const joinSpy = vi.spyOn(api, "joinMeeting").mockResolvedValue(makeSession("tok-2"));
    const { rerender } = render(<SocketHarness session={makeSession("tok-1")} onTerminal={() => {}} />);
    const ws = MockWebSocket.instances[0];

    act(() => {
      ws.onclose?.({ code: 1006 } as CloseEvent);
    });
    // Reconnect is scheduled; the session is then released (e.g. duplicate-tab collision).
    rerender(<SocketHarness session={null} onTerminal={() => {}} />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30000);
    });
    expect(joinSpy).not.toHaveBeenCalled();
    expect(MockWebSocket.instances).toHaveLength(1);

    // And an open socket is closed (without leave_meeting) when the session is released.
    rerender(<SocketHarness session={makeSession("tok-3")} onTerminal={() => {}} />);
    const ws2 = MockWebSocket.instances[1];
    rerender(<SocketHarness session={null} onTerminal={() => {}} />);
    expect(ws2.close).toHaveBeenCalled();
    const sentTypes = ws2.send.mock.calls.map((c) => JSON.parse(c[0] as string).type);
    expect(sentTypes).not.toContain("leave_meeting");
  });
});

// ---------------------------------------------------------------------------
// Pre-Join: conflict -> fresh identity, never a takeover (S2)
// ---------------------------------------------------------------------------

describe("Pre-Join session conflict handling (S2)", () => {
  beforeEach(resetBrowserState);
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("on PARTICIPANT_SESSION_CONFLICT mints a fresh client_session_id and joins as a new participant", async () => {
    const originalId = getOrCreateClientSessionId();
    const lookup = {
      id: "m1",
      meeting_code: CODE,
      invite_token: "inv1",
      title: "Daily",
      description: null,
      meeting_type: "instant",
      status: "active",
      host_display_name: "Host",
      scheduled_start_at: null,
      duration_minutes: 60,
      participant_count: 1,
      can_join: true,
      join_blocked_reason: null,
    };
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<unknown>>(async (url) => {
      if (url.includes("/lookup")) return { ok: true, json: async () => lookup };
      const joinCalls = fetchMock.mock.calls.filter((c) => String(c[0]).includes("/join")).length;
      if (joinCalls === 1) {
        return {
          ok: false,
          status: 409,
          json: async () => ({ detail: { code: "PARTICIPANT_SESSION_CONFLICT", message: "in use" } }),
        };
      }
      return { ok: true, json: async () => makeSession("tok-new", { rejoin_token: "rejoin-new" }) };
    });
    vi.stubGlobal("fetch", fetchMock);

    await act(async () => {
      render(
        <Suspense fallback={null}>
          <PreJoinPage params={Promise.resolve({ identifier: CODE })} />
        </Suspense>
      );
    });

    const joinButton = await screen.findByRole("button", { name: /^Join$/ }, { timeout: 2000 });
    await act(async () => {
      fireEvent.click(joinButton);
    });

    await waitFor(() => expect(getJoinSession(CODE)?.participant_token).toBe("tok-new"));
    const joinBodies = fetchMock.mock.calls
      .filter((c) => String(c[0]).includes("/join"))
      .map((c) => JSON.parse(c[1]?.body as string));
    expect(joinBodies).toHaveLength(2);
    expect(joinBodies[0].client_session_id).toBe(originalId);
    expect(joinBodies[1].client_session_id).not.toBe(originalId);
    expect(joinBodies[1].rejoin_token).toBeNull();
    expect(getRejoinToken(CODE, joinBodies[1].client_session_id)).toBe("rejoin-new");

    const joinHeaders = fetchMock.mock.calls.find((c) => String(c[0]).includes("/join"))?.[1]
      ?.headers as Record<string, string>;
    expect(joinHeaders["X-Workspace-Key"]).toMatch(/^[0-9a-f]{48}$/);
  });
});
