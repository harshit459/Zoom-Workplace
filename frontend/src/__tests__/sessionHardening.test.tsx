import { Suspense } from "react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Room } from "livekit-client";
import { Track } from "livekit-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PreJoinPage from "@/app/join/[identifier]/page";
import { collectRoomTracks, participantIdFromIdentity } from "@/hooks/useLiveKitRoom";
import { useMeetingSocket } from "@/hooks/useMeetingSocket";
import * as api from "@/lib/api";
import { ApiClientError, joinMeeting } from "@/lib/api";
import {
  getJoinProof,
  getOrCreateClientSessionId,
  getOrCreatePendingJoin,
  getRejoinToken,
  getWorkspaceKeyForJoin,
  recordJoinSuccess,
  rotateClientSessionId,
  saveRejoinToken,
} from "@/lib/storage";
import type { JoinMeetingResponse } from "@/types/meeting";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/join",
}));

const CODE = "1234567890";

function makeSession(token: string, rejoin: string): JoinMeetingResponse {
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
    rejoin_token: rejoin,
    livekit: { enabled: false, url: null, token: null },
    participants: [],
  };
}

class MockWebSocket {
  static instances: MockWebSocket[] = [];
  readyState = 1;
  onopen: (() => void) | null = null;
  onmessage: ((e: MessageEvent) => void) | null = null;
  onclose: ((e: CloseEvent) => void) | null = null;
  send = vi.fn();
  close = vi.fn();
  constructor(public url: string) {
    MockWebSocket.instances.push(this);
  }
}

function resetState() {
  window.sessionStorage.clear();
  window.localStorage.clear();
  MockWebSocket.instances = [];
}

// ---------------------------------------------------------------------------
// Pending join attempt (attempt ID + initial join secret)
// ---------------------------------------------------------------------------

describe("pending join attempt", () => {
  beforeEach(resetState);
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("is reused across retries, matches server constraints, and is never the session ID", () => {
    const sid = getOrCreateClientSessionId();
    const a = getOrCreatePendingJoin(CODE, sid);
    const b = getOrCreatePendingJoin(CODE, sid);
    expect(b).toEqual(a);
    expect(a.attemptId).toMatch(/^[0-9a-f]{32}$/);
    expect(a.initialJoinSecret).toMatch(/^[0-9a-f]{64}$/);
    expect(a.initialJoinSecret).not.toBe(sid);
    expect(a.initialJoinSecret).not.toBe(a.attemptId);
  });

  it("survives a reload (tab-scoped storage) and is replaced after a successful join", () => {
    const sid = getOrCreateClientSessionId();
    const first = getOrCreatePendingJoin(CODE, sid);
    // Same tab after reload: sessionStorage persists, so a lost response can still be replayed.
    expect(getJoinProof(CODE, sid).join_attempt_id).toBe(first.attemptId);

    recordJoinSuccess(CODE, sid, "rejoin-new");
    expect(getRejoinToken(CODE, sid)).toBe("rejoin-new");
    const next = getOrCreatePendingJoin(CODE, sid);
    expect(next.attemptId).not.toBe(first.attemptId);
    expect(next.initialJoinSecret).not.toBe(first.initialJoinSecret);
  });

  it("is dropped on duplicate-tab collision so cloned tabs never share it", () => {
    const sid = getOrCreateClientSessionId();
    const cloned = getOrCreatePendingJoin(CODE, sid);
    saveRejoinToken(CODE, sid, "cloned-rejoin");

    const freshSid = rotateClientSessionId();
    const fresh = getJoinProof(CODE, freshSid);
    expect(fresh.rejoin_token).toBeNull();
    expect(fresh.join_attempt_id).not.toBe(cloned.attemptId);
    expect(fresh.initial_join_secret).not.toBe(cloned.initialJoinSecret);
    expect(JSON.stringify(window.sessionStorage)).not.toContain(cloned.initialJoinSecret);
  });

  it("is bound to the client_session_id it was created for", () => {
    const a = getOrCreatePendingJoin(CODE, "session-aaaaaaaa");
    const b = getOrCreatePendingJoin(CODE, "session-bbbbbbbb");
    expect(b.attemptId).not.toBe(a.attemptId);
  });
});

// ---------------------------------------------------------------------------
// Workspace key is always sent on join (Issue 3)
// ---------------------------------------------------------------------------

describe("X-Workspace-Key on join", () => {
  beforeEach(resetState);
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("falls back to a tab-scoped key when localStorage is blocked and still sends the header", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (this: Storage, key: string) {
      if (this === window.localStorage) throw new Error("blocked");
      return Object.prototype.hasOwnProperty.call(this, key) ? (this as unknown as Record<string, string>)[key] : null;
    });
    const key = getWorkspaceKeyForJoin();
    expect(key).toMatch(/^[0-9a-f]{48}$/);
    expect(getWorkspaceKeyForJoin()).toBe(key);

    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => makeSession("t", "r") }));
    vi.stubGlobal("fetch", fetchMock);
    await joinMeeting(CODE, {
      display_name: "G",
      client_session_id: "session-aaaaaaaa",
      initial_muted: false,
      initial_video_on: true,
      join_attempt_id: "a".repeat(32),
    });
    const init = (fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect((init.headers as Record<string, string>)["X-Workspace-Key"]).toBe(key);
  });
});

// ---------------------------------------------------------------------------
// Pre-Join: proof fields and retry idempotency
// ---------------------------------------------------------------------------

describe("Pre-Join join request", () => {
  beforeEach(resetState);
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("sends attempt ID + initial secret, reuses them after a network failure, never in the URL", async () => {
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
    let joinCalls = 0;
    const fetchMock = vi.fn<(url: string, init?: RequestInit) => Promise<unknown>>(async (url) => {
      if (url.includes("/lookup")) return { ok: true, json: async () => lookup };
      joinCalls += 1;
      if (joinCalls === 1) throw new TypeError("Failed to fetch"); // response lost
      return { ok: true, json: async () => makeSession("tok", "rejoin-1") };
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
    await waitFor(() => expect(joinCalls).toBe(1));
    await act(async () => {
      fireEvent.click(await screen.findByRole("button", { name: /^Join$/ }));
    });
    await waitFor(() => expect(joinCalls).toBe(2));

    const joins = fetchMock.mock.calls.filter((c) => String(c[0]).includes("/join"));
    const bodies = joins.map((c) => JSON.parse(c[1]?.body as string));
    expect(bodies[0].join_attempt_id).toMatch(/^[0-9a-f]{32}$/);
    expect(bodies[0].initial_join_secret).toMatch(/^[0-9a-f]{64}$/);
    expect(bodies[1].join_attempt_id).toBe(bodies[0].join_attempt_id);
    expect(bodies[1].initial_join_secret).toBe(bodies[0].initial_join_secret);
    for (const call of joins) {
      expect(String(call[0])).not.toContain(bodies[0].initial_join_secret);
      expect(String(call[0])).not.toContain(bodies[0].join_attempt_id);
    }
    await waitFor(() => expect(getRejoinToken(CODE, bodies[0].client_session_id)).toBe("rejoin-1"));
  });
});

// ---------------------------------------------------------------------------
// WebSocket reconnect: same attempt across transient failures
// ---------------------------------------------------------------------------

function SocketHarness({ session }: { session: JoinMeetingResponse }) {
  useMeetingSocket({
    meetingCode: CODE,
    session,
    getLatestMediaPrefs: () => ({ isMuted: false, isVideoOn: true }),
    onRoomState: () => {},
    onParticipantJoined: () => {},
    onParticipantUpdated: () => {},
    onParticipantLeft: () => {},
    onForceMute: () => {},
    onTerminalState: () => {},
    onSessionRefreshed: () => {},
  });
  return null;
}

describe("useMeetingSocket reconnect idempotency", () => {
  beforeEach(() => {
    resetState();
    vi.stubGlobal("WebSocket", MockWebSocket);
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("keeps the pending attempt after a transient failure so the next retry replays it", async () => {
    // Automatic retry with backoff is Phase 2 (item 6); this phase guarantees that whatever
    // retries next (Phase 2 backoff or the user via Pre-Join) presents the same attempt.
    const sid = getOrCreateClientSessionId();
    saveRejoinToken(CODE, sid, "rejoin-1");
    const joinSpy = vi
      .spyOn(api, "joinMeeting")
      .mockRejectedValueOnce(new ApiClientError(503, "SERVICE_BUSY", "busy"));

    render(<SocketHarness session={makeSession("tok-1", "rejoin-1")} />);
    act(() => {
      MockWebSocket.instances[0].onclose?.({ code: 1006 } as CloseEvent);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });

    expect(joinSpy).toHaveBeenCalledTimes(1);
    const sent = joinSpy.mock.calls[0][1];
    expect(sent.rejoin_token).toBe("rejoin-1");
    expect(getJoinProof(CODE, sid).join_attempt_id).toBe(sent.join_attempt_id);
    expect(getJoinProof(CODE, sid).initial_join_secret).toBe(sent.initial_join_secret);
    expect(getRejoinToken(CODE, sid)).toBe("rejoin-1");
  });

  it("stores the rotated credential and closes the attempt after a successful rejoin", async () => {
    const sid = getOrCreateClientSessionId();
    saveRejoinToken(CODE, sid, "rejoin-1");
    const before = getJoinProof(CODE, sid).join_attempt_id;
    const joinSpy = vi.spyOn(api, "joinMeeting").mockResolvedValueOnce(makeSession("tok-2", "rejoin-2"));

    render(<SocketHarness session={makeSession("tok-1", "rejoin-1")} />);
    act(() => {
      MockWebSocket.instances[0].onclose?.({ code: 1006 } as CloseEvent);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });

    expect(joinSpy).toHaveBeenCalledTimes(1);
    expect(joinSpy.mock.calls[0][1].join_attempt_id).toBe(before);
    expect(getRejoinToken(CODE, sid)).toBe("rejoin-2");
    expect(getJoinProof(CODE, sid).join_attempt_id).not.toBe(before);
  });

  it("clears the attempt when the server answers with a session conflict", async () => {
    const sid = getOrCreateClientSessionId();
    const before = getJoinProof(CODE, sid).join_attempt_id;
    vi.spyOn(api, "joinMeeting").mockRejectedValueOnce(
      new ApiClientError(409, "PARTICIPANT_SESSION_CONFLICT", "conflict")
    );
    render(<SocketHarness session={makeSession("tok-1", "rejoin-1")} />);
    act(() => {
      MockWebSocket.instances[0].onclose?.({ code: 1006 } as CloseEvent);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(getJoinProof(CODE, sid).join_attempt_id).not.toBe(before);
  });
});

// ---------------------------------------------------------------------------
// Generation-specific LiveKit identities map back to participant IDs
// ---------------------------------------------------------------------------

describe("LiveKit identity mapping", () => {
  it("strips the generation suffix and leaves legacy identities untouched", () => {
    expect(participantIdFromIdentity("2b6f0c4e-1111-4222-8333-444455556666:7")).toBe(
      "2b6f0c4e-1111-4222-8333-444455556666"
    );
    expect(participantIdFromIdentity("legacy-participant")).toBe("legacy-participant");
    expect(participantIdFromIdentity("weird:suffix")).toBe("weird:suffix");
  });

  it("keys collected tracks by participant ID", () => {
    const cam = { id: "cam" } as unknown as Track;
    const mic = { id: "mic" } as unknown as Track;
    const remote = {
      identity: "p-remote:3",
      name: "Remote",
      getTrackPublication: (source: Track.Source) => {
        if (source === Track.Source.Camera) return { track: cam, isMuted: false };
        if (source === Track.Source.Microphone) return { track: mic, isMuted: false };
        return undefined;
      },
    };
    const room = {
      localParticipant: { identity: "p-local:1", name: "Me", getTrackPublication: () => undefined },
      remoteParticipants: new Map([["p-remote:3", remote]]),
    } as unknown as Room;
    const collected = collectRoomTracks(room);
    expect(collected.videoTracksByIdentity.get("p-remote")).toBe(cam);
    expect(collected.audioTracksByIdentity.get("p-remote")).toBe(mic);
  });
});
