import { Suspense } from "react";
import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PreJoinPage from "@/app/join/[identifier]/page";
import { listMeetings, lookupMeeting } from "@/lib/api";
import { getOrCreateWorkspaceKey, setHostSecret } from "@/lib/storage";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  usePathname: () => "/join",
}));

describe("Workspace key & scheduled host lookup", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("generates and persists a cryptographic workspace key and sends X-Workspace-Key", async () => {
    const key1 = getOrCreateWorkspaceKey();
    const key2 = getOrCreateWorkspaceKey();
    expect(key1).toHaveLength(48);
    expect(key2).toBe(key1);

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ upcoming: [], recent: [] }),
    });
    vi.stubGlobal("fetch", fetchMock);

    await listMeetings();
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const headers = fetchMock.mock.calls[0][1].headers as Record<string, string>;
    expect(headers["X-Workspace-Key"]).toBe(key1);
  });

  it("performs 2-step lookup using meeting_code when host opens scheduled meeting via invite URL", async () => {
    setHostSecret("8429103341", "host-secret-xyz");

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          id: "m1",
          meeting_code: "8429103341",
          invite_token: "invite-tok-abc",
          title: "Scheduled Sync",
          description: null,
          meeting_type: "scheduled",
          status: "scheduled",
          host_display_name: "Host",
          scheduled_start_at: "2026-12-20T10:00:00Z",
          duration_minutes: 30,
          participant_count: 0,
          can_join: false,
          join_blocked_reason: "MEETING_NOT_STARTED",
        }),
      })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          id: "m1",
          meeting_code: "8429103341",
          invite_token: "invite-tok-abc",
          title: "Scheduled Sync",
          description: null,
          meeting_type: "scheduled",
          status: "scheduled",
          host_display_name: "Host",
          scheduled_start_at: "2026-12-20T10:00:00Z",
          duration_minutes: 30,
          participant_count: 0,
          can_join: true,
          join_blocked_reason: null,
        }),
      });
    vi.stubGlobal("fetch", fetchMock);

    const res = await lookupMeeting("invite-tok-abc");
    expect(res.can_join).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const secondHeaders = fetchMock.mock.calls[1][1].headers as Record<string, string>;
    expect(secondHeaders["X-Host-Secret"]).toBe("host-secret-xyz");
  });

  it("renders Start Meeting for host via meeting code or invite URL, and blocks guest", async () => {
    setHostSecret("8429103341", "host-secret-xyz");

    // Host opening via invite URL
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            id: "m1",
            meeting_code: "8429103341",
            invite_token: "invite-tok-abc",
            title: "Scheduled Sync",
            description: null,
            meeting_type: "scheduled",
            status: "scheduled",
            host_display_name: "Host",
            scheduled_start_at: "2026-12-20T10:00:00Z",
            duration_minutes: 30,
            participant_count: 0,
            can_join: false,
            join_blocked_reason: "MEETING_NOT_STARTED",
          }),
        })
        .mockResolvedValueOnce({
          ok: true,
          json: async () => ({
            id: "m1",
            meeting_code: "8429103341",
            invite_token: "invite-tok-abc",
            title: "Scheduled Sync",
            description: null,
            meeting_type: "scheduled",
            status: "scheduled",
            host_display_name: "Host",
            scheduled_start_at: "2026-12-20T10:00:00Z",
            duration_minutes: 30,
            participant_count: 0,
            can_join: true,
            join_blocked_reason: null,
          }),
        })
    );

    await act(async () => {
      render(
        <Suspense fallback={null}>
          <PreJoinPage params={Promise.resolve({ identifier: "invite-tok-abc" })} />
        </Suspense>
      );
    });

    expect(await screen.findByRole("button", { name: /Start Meeting/i })).toBeTruthy();

    // Guest opening same invite URL without host secret -> blocked
    window.localStorage.clear();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          id: "m1",
          meeting_code: "8429103341",
          invite_token: "invite-tok-abc",
          title: "Scheduled Sync",
          description: null,
          meeting_type: "scheduled",
          status: "scheduled",
          host_display_name: "Host",
          scheduled_start_at: "2026-12-20T10:00:00Z",
          duration_minutes: 30,
          participant_count: 0,
          can_join: false,
          join_blocked_reason: "MEETING_NOT_STARTED",
        }),
      })
    );

    await act(async () => {
      render(
        <Suspense fallback={null}>
          <PreJoinPage params={Promise.resolve({ identifier: "invite-tok-abc" })} />
        </Suspense>
      );
    });

    expect(
      await screen.findByText(/Waiting for the host \(Host\) to start this meeting/i)
    ).toBeTruthy();
  });
});
