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

  it("enforces 11 + 1 gallery overflow rule for 1, 11, 12, 15, 25, and 50 participants and opens Participants panel", () => {
    expect(computeGalleryLayout(1, false)).toEqual({ pageSize: 11, cols: 1 });
    expect(computeGalleryLayout(2, false)).toEqual({ pageSize: 11, cols: 2 });
    expect(computeGalleryLayout(4, false)).toEqual({ pageSize: 11, cols: 2 });
    expect(computeGalleryLayout(6, false)).toEqual({ pageSize: 11, cols: 3 });
    expect(computeGalleryLayout(12, false)).toEqual({ pageSize: 11, cols: 4 });
    expect(computeGalleryLayout(12, true)).toEqual({ pageSize: 11, cols: 2 });

    // 11 participants -> all 11 shown, NO overflow tile
    const { rerender } = render(
      <VideoGrid
        participants={makeParticipants(11)}
        selfId="p-1"
        activeSpeakerIds={new Set()}
        videoTracksByIdentity={new Map()}
        screenShare={null}
      />
    );
    expect(screen.getByText("User 11")).toBeTruthy();
    expect(screen.queryByText(/more participant/i)).toBeNull();

    // 12 participants -> 11 + "+1 more participant"
    const onOpenParticipants = vi.fn();
    rerender(
      <VideoGrid
        participants={makeParticipants(12)}
        selfId="p-1"
        onOpenParticipants={onOpenParticipants}
        activeSpeakerIds={new Set()}
        videoTracksByIdentity={new Map()}
        screenShare={null}
      />
    );
    expect(screen.getByText("+1")).toBeTruthy();
    expect(screen.getByText("more participant")).toBeTruthy();
    expect(screen.queryByText("User 12")).toBeNull();

    // Clicking overflow tile opens Participants panel
    act(() => {
      fireEvent.click(screen.getByRole("button", { name: /View 1 more participant/i }));
    });
    expect(onOpenParticipants).toHaveBeenCalledTimes(1);

    // 15, 25, 50 participants -> +4, +14, +39 while keeping selfId ("User 20") visible!
    for (const [count, expectedOverflow] of [
      [15, "+4"],
      [25, "+14"],
      [50, "+39"],
    ] as const) {
      rerender(
        <VideoGrid
          participants={makeParticipants(count)}
          selfId="p-15"
          activeSpeakerIds={new Set()}
          videoTracksByIdentity={new Map()}
          screenShare={null}
        />
      );
      expect(screen.getByText(expectedOverflow)).toBeTruthy();
      expect(screen.getByText("more participants")).toBeTruthy();
      expect(screen.getByText("User 15 (You)")).toBeTruthy();
    }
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
