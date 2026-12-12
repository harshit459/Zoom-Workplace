import { act, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computeReconnectDelayMs, useMeetingSocket } from "@/hooks/useMeetingSocket";
import * as api from "@/lib/api";
import type { JoinMeetingResponse } from "@/types/meeting";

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

function makeSession(token: string): JoinMeetingResponse {
  return {
    meeting: {
      id: "m1",
      meeting_code: "1234567890",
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
    participant: {
      id: "p1",
      display_name: "Host",
      is_host: true,
      is_muted: false,
      is_video_on: true,
    },
    participant_token: token,
    rejoin_token: "rejoin-test-token",
    livekit: { enabled: false, url: null, token: null },
    participants: [],
  };
}

describe("useMeetingSocket reconnection backoff", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    MockWebSocket.instances = [];
    vi.stubGlobal("WebSocket", MockWebSocket);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("computes exponential backoff capped at 10s", () => {
    expect(computeReconnectDelayMs(0)).toBe(1000);
    expect(computeReconnectDelayMs(1)).toBe(2000);
    expect(computeReconnectDelayMs(2)).toBe(4000);
    expect(computeReconnectDelayMs(3)).toBe(8000);
    expect(computeReconnectDelayMs(4)).toBe(10000);
    expect(computeReconnectDelayMs(5)).toBe(10000);
  });

  it("does not reset backoff on short-lived connections and enforces MAX_RECONNECT_ATTEMPTS (5)", async () => {
    let tokenCounter = 1;
    const joinSpy = vi
      .spyOn(api, "joinMeeting")
      .mockImplementation(async () => makeSession(`tok-${++tokenCounter}`));

    render(
      <TestSocketHarness initialSession={makeSession("tok-1")} />
    );

    // 5 consecutive short-lived connections (open then close after 5s, < 30s stability threshold)
    const expectedDelays = [1000, 2000, 4000, 8000, 10000];
    for (let i = 0; i < expectedDelays.length; i++) {
      const ws = MockWebSocket.instances[i];
      expect(ws).toBeDefined();
      act(() => {
        ws.onopen?.();
      });
      // Advance 5s (< 30s) then drop connection
      act(() => {
        vi.advanceTimersByTime(5000);
        ws.onclose?.({ code: 1006 } as CloseEvent);
      });

      // Should not reconnect before expected exponential delay
      await act(async () => {
        await vi.advanceTimersByTimeAsync(expectedDelays[i] - 100);
      });
      expect(joinSpy).toHaveBeenCalledTimes(i);

      await act(async () => {
        await vi.advanceTimersByTimeAsync(100);
      });
      expect(joinSpy).toHaveBeenCalledTimes(i + 1);
    }

    // 6th disconnect after 5 attempts must stop retrying
    const lastWs = MockWebSocket.instances[5];
    expect(lastWs).toBeDefined();
    act(() => {
      lastWs.onclose?.({ code: 1006 } as CloseEvent);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(20000);
    });
    expect(joinSpy).toHaveBeenCalledTimes(5);
  });

  it("resets backoff counter after remaining connected for 30s", async () => {
    const joinSpy = vi
      .spyOn(api, "joinMeeting")
      .mockResolvedValue(makeSession("tok-refreshed"));

    render(<TestSocketHarness initialSession={makeSession("tok-1")} />);

    // First unstable drop -> attempt becomes 1 (next would be 2000ms)
    const ws0 = MockWebSocket.instances[0];
    act(() => {
      ws0.onopen?.();
      vi.advanceTimersByTime(2000);
      ws0.onclose?.({ code: 1006 } as CloseEvent);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(joinSpy).toHaveBeenCalledTimes(1);

    // Second connection stays healthy for 30s -> resets attemptRef to 0
    const ws1 = MockWebSocket.instances[1];
    act(() => {
      ws1.onopen?.();
      vi.advanceTimersByTime(30000);
      ws1.onclose?.({ code: 1006 } as CloseEvent);
    });

    // Should reconnect after 1000ms (attempt 0), not 2000ms
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(joinSpy).toHaveBeenCalledTimes(2);
  });
});

function TestSocketHarness({ initialSession }: { initialSession: JoinMeetingResponse }) {
  useMeetingSocket({
    meetingCode: "1234567890",
    session: initialSession,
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
