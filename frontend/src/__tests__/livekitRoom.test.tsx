import { act, fireEvent, render, screen } from "@testing-library/react";
import { RoomEvent, Track } from "livekit-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RemoteAudioRenderer } from "@/components/meeting-room/RemoteAudioRenderer";
import { collectRoomTracks, useLiveKitRoom } from "@/hooks/useLiveKitRoom";

const mockRoomInstances: MockRoom[] = [];

class MockRoom {
  handlers: Record<string, Array<(...args: unknown[]) => void>> = {};
  localParticipant = {
    identity: "local-1",
    name: "Local User",
    getTrackPublication: vi.fn(() => undefined),
    setMicrophoneEnabled: vi.fn().mockResolvedValue(undefined),
    setCameraEnabled: vi.fn().mockResolvedValue(undefined),
    setScreenShareEnabled: vi.fn().mockResolvedValue(undefined),
  };
  remoteParticipants = new Map<string, unknown>();
  connect = vi.fn().mockResolvedValue(undefined);
  disconnect = vi.fn().mockResolvedValue(undefined);
  startAudio = vi.fn().mockResolvedValue(undefined);
  switchActiveDevice = vi.fn().mockResolvedValue(undefined);

  constructor() {
    mockRoomInstances.push(this);
  }

  on(event: string, fn: (...args: unknown[]) => void) {
    this.handlers[event] = this.handlers[event] || [];
    this.handlers[event].push(fn);
    return this;
  }

  emit(event: string, ...args: unknown[]) {
    for (const fn of this.handlers[event] || []) {
      fn(...args);
    }
  }

  removeAllListeners() {
    this.handlers = {};
    return this;
  }
}

vi.mock("livekit-client", async () => {
  const actual = await vi.importActual<typeof import("livekit-client")>("livekit-client");
  return {
    ...actual,
    Room: function () {
      return new MockRoom();
    },
  };
});

function makeMockTrack(id: string) {
  return {
    id,
    attach: vi.fn(),
    detach: vi.fn(),
  } as unknown as Track;
}

function makeParticipant(
  identity: string,
  name: string,
  tracks: { mic?: Track; micMuted?: boolean; cam?: Track; camMuted?: boolean }
) {
  return {
    identity,
    name,
    getTrackPublication: (source: Track.Source) => {
      if (source === Track.Source.Microphone && tracks.mic) {
        return { track: tracks.mic, isMuted: Boolean(tracks.micMuted) };
      }
      if (source === Track.Source.Camera && tracks.cam) {
        return { track: tracks.cam, isMuted: Boolean(tracks.camMuted) };
      }
      return undefined;
    },
  };
}

describe("collectRoomTracks & RemoteAudioRenderer", () => {
  beforeEach(() => {
    mockRoomInstances.length = 0;
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("collects remote microphone tracks, supports multiple participants, and excludes local mic", () => {
    const localMic = makeMockTrack("local-mic");
    const remoteMic1 = makeMockTrack("remote-mic-1");
    const remoteMic2 = makeMockTrack("remote-mic-2");
    const remoteCam1 = makeMockTrack("remote-cam-1");

    const fakeRoom = {
      localParticipant: makeParticipant("local-1", "Me", { mic: localMic }),
      remoteParticipants: new Map([
        ["remote-1", makeParticipant("remote-1", "Alice", { mic: remoteMic1, cam: remoteCam1 })],
        ["remote-2", makeParticipant("remote-2", "Bob", { mic: remoteMic2 })],
      ]),
    } as unknown as Parameters<typeof collectRoomTracks>[0];

    const collected = collectRoomTracks(fakeRoom);

    expect(collected.audioTracksByIdentity.has("local-1")).toBe(false);
    expect(collected.audioTracksByIdentity.size).toBe(2);
    expect(collected.audioTracksByIdentity.get("remote-1")).toBe(remoteMic1);
    expect(collected.audioTracksByIdentity.get("remote-2")).toBe(remoteMic2);
    expect(collected.videoTracksByIdentity.get("remote-1")).toBe(remoteCam1);
  });

  it("excludes muted remote microphone tracks", () => {
    const remoteMicMuted = makeMockTrack("remote-mic-muted");
    const fakeRoom = {
      localParticipant: makeParticipant("local-1", "Me", {}),
      remoteParticipants: new Map([
        ["remote-1", makeParticipant("remote-1", "Alice", { mic: remoteMicMuted, micMuted: true })],
      ]),
    } as unknown as Parameters<typeof collectRoomTracks>[0];

    const collected = collectRoomTracks(fakeRoom);
    expect(collected.audioTracksByIdentity.size).toBe(0);
  });

  it("attaches remote audio tracks and detaches cleanly on disconnect and unmount", () => {
    const playSpy = vi
      .spyOn(HTMLMediaElement.prototype, "play")
      .mockResolvedValue(undefined);

    const track1 = makeMockTrack("t1");
    const track2 = makeMockTrack("t2");
    const map = new Map<string, Track>([
      ["p1", track1],
      ["p2", track2],
    ]);

    const { rerender, unmount } = render(
      <RemoteAudioRenderer audioTracksByIdentity={map} />
    );

    expect(track1.attach).toHaveBeenCalledTimes(1);
    expect(track2.attach).toHaveBeenCalledTimes(1);
    expect(playSpy).toHaveBeenCalledTimes(2);

    // Participant p2 disconnects / track unsubscribed
    const mapAfterDisconnect = new Map<string, Track>([["p1", track1]]);
    rerender(<RemoteAudioRenderer audioTracksByIdentity={mapAfterDisconnect} />);
    expect(track2.detach).toHaveBeenCalledTimes(1);

    // Unmount detaches remaining track1
    unmount();
    expect(track1.detach).toHaveBeenCalledTimes(1);
  });

  it("handles browser autoplay rejection with Enable Audio button", async () => {
    const playSpy = vi
      .spyOn(HTMLMediaElement.prototype, "play")
      .mockRejectedValueOnce(new DOMException("Autoplay blocked", "NotAllowedError"))
      .mockResolvedValue(undefined);

    const onStartAudio = vi.fn().mockResolvedValue(undefined);
    const track1 = makeMockTrack("t1");
    const map = new Map<string, Track>([["p1", track1]]);

    render(<RemoteAudioRenderer audioTracksByIdentity={map} onStartAudio={onStartAudio} />);

    const btn = await screen.findByRole("button", { name: /Enable Audio/i });
    expect(btn).toBeTruthy();

    await act(async () => {
      fireEvent.click(btn);
    });

    expect(onStartAudio).toHaveBeenCalledTimes(1);
    expect(playSpy).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole("button", { name: /Enable Audio/i })).toBeNull();
  });

  it("reports failure (false) for media controls when LiveKit is configured but disconnected", async () => {
    let hookResult!: ReturnType<typeof useLiveKitRoom>;
    function TestHarness({
      livekit,
    }: {
      livekit: { enabled: boolean; url: string | null; token: string | null };
    }) {
      hookResult = useLiveKitRoom({
        livekit,
        initialMuted: false,
        initialVideoOn: true,
      });
      return null;
    }

    const { rerender } = render(
      <TestHarness livekit={{ enabled: true, url: "wss://lk.test", token: "tok" }} />
    );

    const room = mockRoomInstances[0];
    expect(room).toBeDefined();

    // Wait for initial connect promise to settle, then simulate unexpected room disconnect
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
      room.emit(RoomEvent.Disconnected);
    });

    expect(hookResult.isMediaReady).toBe(false);
    let micOk = true;
    let camOk = true;
    await act(async () => {
      micOk = await hookResult.setMicEnabled(true);
      camOk = await hookResult.setCameraEnabled(true);
    });
    expect(micOk).toBe(false);
    expect(camOk).toBe(false);
    expect(hookResult.mediaError).toContain("not connected");

    // When LiveKit credentials are genuinely absent, WS-only toggles still return true
    rerender(<TestHarness livekit={{ enabled: false, url: null, token: null }} />);
    await act(async () => {
      micOk = await hookResult.setMicEnabled(true);
    });
    expect(micOk).toBe(true);
  });

  it("updates audioTracksByIdentity on TrackSubscribed and TrackUnsubscribed", async () => {
    let hookResult!: ReturnType<typeof useLiveKitRoom>;
    function TestHarness() {
      hookResult = useLiveKitRoom({
        livekit: { enabled: true, url: "wss://lk.test", token: "tok" },
        initialMuted: false,
        initialVideoOn: false,
      });
      return null;
    }

    render(<TestHarness />);
    const room = mockRoomInstances[0];
    const remoteMic = makeMockTrack("sub-mic-1");

    await act(async () => {
      await Promise.resolve();
      room.remoteParticipants.set(
        "remote-9",
        makeParticipant("remote-9", "Zoe", { mic: remoteMic })
      );
      room.emit(RoomEvent.TrackSubscribed);
    });

    expect(hookResult.audioTracksByIdentity.get("remote-9")).toBe(remoteMic);

    await act(async () => {
      room.remoteParticipants.delete("remote-9");
      room.emit(RoomEvent.ParticipantDisconnected);
    });

    expect(hookResult.audioTracksByIdentity.size).toBe(0);
  });
});

describe("RemoteAudioRenderer Enable Audio recovery edge cases", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("keeps Enable Audio button visible when playback continues to fail after clicking", async () => {
    const playSpy = vi
      .spyOn(HTMLMediaElement.prototype, "play")
      .mockRejectedValue(new DOMException("Autoplay still blocked", "NotAllowedError"));

    const onStartAudio = vi.fn().mockResolvedValue(undefined);
    const track1 = makeMockTrack("t1");
    render(
      <RemoteAudioRenderer
        audioTracksByIdentity={new Map([["p1", track1]])}
        onStartAudio={onStartAudio}
      />
    );

    const btn = await screen.findByRole("button", { name: /Enable Audio/i });
    await act(async () => {
      fireEvent.click(btn);
    });

    expect(onStartAudio).toHaveBeenCalledTimes(1);
    expect(playSpy).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("button", { name: /Enable Audio/i })).toBeTruthy();
  });

  it("keeps Enable Audio visible when one participant succeeds and another fails", async () => {
    const track1 = makeMockTrack("t1");
    const track2 = makeMockTrack("t2");

    let callCount = 0;
    vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(() => {
      callCount += 1;
      // Calls 1 & 2: initial mount blocked for both
      if (callCount <= 2) {
        return Promise.reject(new DOMException("Blocked", "NotAllowedError"));
      }
      // Call 3 (p1) succeeds, Call 4 (p2) still fails
      if (callCount === 3) {
        return Promise.resolve();
      }
      return Promise.reject(new DOMException("Still blocked", "NotAllowedError"));
    });

    const onStartAudio = vi.fn().mockResolvedValue(undefined);
    render(
      <RemoteAudioRenderer
        audioTracksByIdentity={
          new Map([
            ["p1", track1],
            ["p2", track2],
          ])
        }
        onStartAudio={onStartAudio}
      />
    );

    const btn = await screen.findByRole("button", { name: /Enable Audio/i });
    await act(async () => {
      fireEvent.click(btn);
    });

    expect(onStartAudio).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: /Enable Audio/i })).toBeTruthy();
  });

  it("ignores failed recovery for an audio element removed while recovery is running", async () => {
    const track1 = makeMockTrack("t1");
    const track2 = makeMockTrack("t2");

    let rejectSecondPlay!: (err: unknown) => void;
    let callCount = 0;
    vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(() => {
      callCount += 1;
      if (callCount <= 2) {
        return Promise.reject(new DOMException("Blocked", "NotAllowedError"));
      }
      if (callCount === 3) {
        return Promise.resolve();
      }
      return new Promise<void>((_res, rej) => {
        rejectSecondPlay = rej;
      });
    });

    const onStartAudio = vi.fn().mockResolvedValue(undefined);
    const { rerender } = render(
      <RemoteAudioRenderer
        audioTracksByIdentity={
          new Map([
            ["p1", track1],
            ["p2", track2],
          ])
        }
        onStartAudio={onStartAudio}
      />
    );

    const btn = await screen.findByRole("button", { name: /Enable Audio/i });

    // Trigger recovery, remove p2 while its play() promise is still pending, then reject p2
    await act(async () => {
      fireEvent.click(btn);
      await Promise.resolve();
      rerender(
        <RemoteAudioRenderer
          audioTracksByIdentity={new Map([["p1", track1]])}
          onStartAudio={onStartAudio}
        />
      );
      rejectSecondPlay(new DOMException("Aborted because removed", "AbortError"));
    });

    expect(screen.queryByRole("button", { name: /Enable Audio/i })).toBeNull();
  });

  it("does not trigger Enable Audio when a detached element rejects later", async () => {
    let rejectDetachedPlay!: (err: unknown) => void;
    vi.spyOn(HTMLMediaElement.prototype, "play").mockImplementation(
      () =>
        new Promise<void>((_res, rej) => {
          rejectDetachedPlay = rej;
        })
    );

    const track1 = makeMockTrack("t1");
    const { rerender } = render(
      <RemoteAudioRenderer audioTracksByIdentity={new Map([["p1", track1]])} />
    );

    // Detach track1 before its initial play() promise rejects
    await act(async () => {
      rerender(<RemoteAudioRenderer audioTracksByIdentity={new Map()} />);
      rejectDetachedPlay(new DOMException("Detached element rejected", "AbortError"));
      await Promise.resolve();
    });

    expect(screen.queryByRole("button", { name: /Enable Audio/i })).toBeNull();
  });
});

describe("Device switch error handling", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns false and surfaces mediaError when switching audio/video device fails", async () => {
    let hookResult!: ReturnType<typeof useLiveKitRoom>;
    function TestHarness() {
      hookResult = useLiveKitRoom({
        livekit: { enabled: true, url: "wss://lk.test", token: "tok" },
        initialMuted: false,
        initialVideoOn: true,
      });
      return null;
    }

    render(<TestHarness />);
    const room = mockRoomInstances[mockRoomInstances.length - 1];
    room.switchActiveDevice.mockRejectedValue(new Error("Device not found"));

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    let audioOk = true;
    let videoOk = true;
    await act(async () => {
      audioOk = await hookResult.switchAudioDevice("bad-mic");
      videoOk = await hookResult.switchVideoDevice("bad-cam");
    });

    expect(audioOk).toBe(false);
    expect(videoOk).toBe(false);
    expect(hookResult.mediaError).toContain("Unable to switch");
  });
});
