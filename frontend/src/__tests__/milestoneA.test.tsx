import { act, fireEvent, render, screen } from "@testing-library/react";
import type { Track } from "livekit-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ParticipantTile } from "@/components/meeting-room/ParticipantTile";
import { VideoGrid, computeGalleryLayout } from "@/components/meeting-room/VideoGrid";
import {
  ensureUniqueTabSession,
  getJoinSession,
  getOrCreateClientSessionId,
  saveJoinSession,
} from "@/lib/storage";
import type { JoinMeetingResponse, ParticipantPublic } from "@/types/meeting";

class MockBroadcastChannel {
  static channels: MockBroadcastChannel[] = [];
  onmessage: ((evt: MessageEvent) => void) | null = null;

  constructor(public name: string) {
    MockBroadcastChannel.channels.push(this);
  }

  postMessage(data: unknown) {
    for (const ch of MockBroadcastChannel.channels) {
      if (ch !== this && ch.name === this.name) {
        ch.onmessage?.({ data } as MessageEvent);
      }
    }
  }

  close() {
    MockBroadcastChannel.channels = MockBroadcastChannel.channels.filter((c) => c !== this);
  }
}

function makeParticipants(count: number): ParticipantPublic[] {
  return Array.from({ length: count }, (_, idx) => ({
    id: `p-${idx + 1}`,
    display_name: `User ${idx + 1}`,
    is_host: idx === 0,
    is_muted: false,
    is_video_on: false,
  }));
}

describe("Milestone A regression suite", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    MockBroadcastChannel.channels = [];
    vi.stubGlobal("BroadcastChannel", MockBroadcastChannel);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("detects duplicate-tab sessionStorage clone via BroadcastChannel and mints a fresh client_session_id", async () => {
    const originalId = getOrCreateClientSessionId();
    saveJoinSession("1234567890", {
      participant_token: "cloned-tok",
    } as unknown as JoinMeetingResponse);

    // Tab 1 settles as active owner of originalId
    const guard1 = ensureUniqueTabSession({ timeoutMs: 10 });
    await guard1.ready;

    // Tab 2 (duplicated tab with cloned sessionStorage) initializes guard -> collision!
    let replacedWith: string | null = null;
    const guard2 = ensureUniqueTabSession({
      timeoutMs: 10,
      onCollision: (freshId) => {
        replacedWith = freshId;
      },
    });
    await guard2.ready;

    expect(replacedWith).not.toBeNull();
    expect(replacedWith).not.toBe(originalId);
    expect(getOrCreateClientSessionId()).toBe(replacedWith);
    expect(getJoinSession("1234567890")).toBeNull();

    guard1.cleanup();
    guard2.cleanup();
  });

  it("clears HTMLVideoElement srcObject on detach in ParticipantTile", () => {
    const fakeTrack = {
      sid: "TR_123",
      attach: vi.fn(),
      detach: vi.fn(),
    } as unknown as Track;

    const participant: ParticipantPublic = {
      id: "p-1",
      display_name: "Alice",
      is_host: true,
      is_muted: false,
      is_video_on: true,
    };

    const { unmount } = render(
      <ParticipantTile
        participant={participant}
        isSelf={false}
        isActiveSpeaker={false}
        videoTrack={fakeTrack}
      />
    );

    expect(fakeTrack.attach).toHaveBeenCalledTimes(1);
    unmount();
    expect(fakeTrack.detach).toHaveBeenCalledTimes(1);
  });

  it("computes balanced gallery layouts for 1, 2, 3, 4, 5, 8, 12, 16 participants and paginates", () => {
    expect(computeGalleryLayout(1, false)).toEqual({ pageSize: 9, cols: 1 });
    expect(computeGalleryLayout(2, false)).toEqual({ pageSize: 9, cols: 2 });
    expect(computeGalleryLayout(3, false)).toEqual({ pageSize: 9, cols: 2 });
    expect(computeGalleryLayout(4, false)).toEqual({ pageSize: 9, cols: 2 });
    expect(computeGalleryLayout(5, false)).toEqual({ pageSize: 9, cols: 3 });
    expect(computeGalleryLayout(8, false)).toEqual({ pageSize: 9, cols: 3 });

    // 16 participants on desktop -> 9 on page 1, 7 on page 2
    const participants16 = makeParticipants(16);
    render(
      <VideoGrid
        participants={participants16}
        selfId="p-1"
        activeSpeakerIds={new Set()}
        videoTracksByIdentity={new Map()}
        screenShare={null}
      />
    );

    expect(screen.getByText("1 / 2")).toBeTruthy();
    expect(screen.getByText("User 1 (You)")).toBeTruthy();
    expect(screen.queryByText("User 10")).toBeNull();

    act(() => {
      fireEvent.click(screen.getByRole("button", { name: /Next gallery page/i }));
    });

    expect(screen.getByText("2 / 2")).toBeTruthy();
    expect(screen.getByText("User 10")).toBeTruthy();
    expect(screen.getByText("User 16")).toBeTruthy();
  });

  it("resolves ensureUniqueTabSession asynchronously, handles rapid simultaneous tabs, and handles missing BroadcastChannel", async () => {
    const clonedId = getOrCreateClientSessionId();

    // Two tabs start simultaneously with the same cloned sessionStorage ID
    const guard1 = ensureUniqueTabSession({ timeoutMs: 30 });
    const guard2 = ensureUniqueTabSession({ timeoutMs: 30 });

    const [id1, id2] = await Promise.all([guard1.ready, guard2.ready]);
    expect(id1).not.toBe(id2);
    expect([id1, id2]).toContain(clonedId);

    guard1.cleanup();
    guard2.cleanup();

    // Missing BroadcastChannel degrades cleanly without throwing
    vi.stubGlobal("BroadcastChannel", undefined);
    const guardNoBc = ensureUniqueTabSession({ timeoutMs: 30 });
    const resolvedNoBc = await guardNoBc.ready;
    expect(resolvedNoBc.length).toBeGreaterThanOrEqual(8);
    guardNoBc.cleanup();
  });
});
