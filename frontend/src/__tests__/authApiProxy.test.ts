import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import nextConfig from "../../next.config";
import {
  changePassword,
  claimWorkspace,
  getCsrfToken,
  getMe,
  login,
  logout,
  setCsrfToken,
  signup,
  updateProfile,
} from "@/lib/api";

function mockJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Phase 3: same-origin proxy & auth API client", () => {
  beforeEach(() => {
    setCsrfToken(null);
    window.localStorage.clear();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    setCsrfToken(null);
  });

  it("configures /api/v1/:path* rewrite in next.config.ts", async () => {
    expect(typeof nextConfig.rewrites).toBe("function");
    const rules = await nextConfig.rewrites!();
    expect(Array.isArray(rules)).toBe(true);
    const apiRule = (rules as Array<{ source: string; destination: string }>).find(
      (r) => r.source === "/api/v1/:path*"
    );
    expect(apiRule).toBeDefined();
    expect(apiRule!.destination).toMatch(/\/api\/v1\/:path\*$/);
  });

  it("uses relative /api/v1 URLs, credentials: include, and manages in-memory CSRF token", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        mockJsonResponse({
          user: {
            id: "u1",
            name: "Alice",
            email: "alice@example.com",
            email_verified: false,
            created_at: "2026-12-13T00:00:00Z",
          },
          csrf_token: "csrf-1",
        }, 201)
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          user: {
            id: "u1",
            name: "Alice Updated",
            email: "alice@example.com",
            email_verified: false,
            created_at: "2026-12-13T00:00:00Z",
          },
        })
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          user: {
            id: "u1",
            name: "Alice Updated",
            email: "alice@example.com",
            email_verified: false,
            created_at: "2026-12-13T00:00:00Z",
          },
          csrf_token: "csrf-2",
        })
      )
      .mockResolvedValueOnce(mockJsonResponse({ status: "ok" }));

    await signup({ name: "Alice", email: "alice@example.com", password: "StrongPassword1!" });
    expect(getCsrfToken()).toBe("csrf-1");

    const [signupUrl, signupInit] = fetchSpy.mock.calls[0];
    expect(signupUrl).toBe("/api/v1/auth/signup");
    expect(signupInit?.credentials).toBe("include");
    expect(window.localStorage.getItem("csrf_token")).toBeNull();

    await updateProfile({ name: "Alice Updated" });
    const [patchUrl, patchInit] = fetchSpy.mock.calls[1];
    expect(patchUrl).toBe("/api/v1/auth/me");
    expect(patchInit?.credentials).toBe("include");
    expect((patchInit?.headers as Record<string, string>)["X-CSRF-Token"]).toBe("csrf-1");

    await changePassword({ current_password: "StrongPassword1!", new_password: "NewPassword123!" });
    expect(getCsrfToken()).toBe("csrf-2");

    await logout();
    expect(getCsrfToken()).toBeNull();
    const [, logoutInit] = fetchSpy.mock.calls[3];
    expect((logoutInit?.headers as Record<string, string>)["X-CSRF-Token"]).toBe("csrf-2");
  });

  it("refreshes CSRF on login/getMe and sends X-Workspace-Key on claimWorkspace", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        mockJsonResponse({
          user: {
            id: "u2",
            name: "Bob",
            email: "bob@example.com",
            email_verified: false,
            created_at: "2026-12-13T00:00:00Z",
          },
          csrf_token: "csrf-login",
        })
      )
      .mockResolvedValueOnce(
        mockJsonResponse({
          user: {
            id: "u2",
            name: "Bob",
            email: "bob@example.com",
            email_verified: false,
            created_at: "2026-12-13T00:00:00Z",
          },
          csrf_token: "csrf-me",
        })
      )
      .mockResolvedValueOnce(mockJsonResponse({ claimed_count: 2 }));

    await login({ email: "bob@example.com", password: "Password123!" });
    expect(getCsrfToken()).toBe("csrf-login");

    await getMe();
    expect(getCsrfToken()).toBe("csrf-me");

    const claimed = await claimWorkspace(true);
    expect(claimed.claimed_count).toBe(2);

    const [claimUrl, claimInit] = fetchSpy.mock.calls[2];
    expect(claimUrl).toBe("/api/v1/auth/claim-workspace");
    expect(claimInit?.credentials).toBe("include");
    const headers = claimInit?.headers as Record<string, string>;
    expect(headers["X-CSRF-Token"]).toBe("csrf-me");
    expect(headers["X-Workspace-Key"]).toBeTruthy();
    expect(JSON.parse(claimInit?.body as string)).toEqual({ confirm: true });
  });
});
