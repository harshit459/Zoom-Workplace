import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { AuthProvider } from "@/contexts/AuthContext";
import LoginPage from "@/app/login/page";
import SignupPage from "@/app/signup/page";
import { AppSettingsModal } from "@/components/dashboard/AppSettingsModal";
import { setCsrfToken } from "@/lib/api";

const pushMock = vi.fn();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock, back: vi.fn(), forward: vi.fn() }),
  usePathname: () => "/",
}));

function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Phase 4: Hybrid Auth UI", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    pushMock.mockReset();
    setCsrfToken(null);
    window.localStorage.clear();
  });

  it("LoginPage signs in successfully and displays generic error on 401", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonRes({ detail: { code: "UNAUTHENTICATED", message: "Auth required." } }, 401))
      .mockResolvedValueOnce(jsonRes({ detail: { code: "INVALID_CREDENTIALS", message: "Invalid email or password." } }, 401))
      .mockResolvedValueOnce(
        jsonRes({
          user: {
            id: "u1",
            name: "Alice",
            email: "alice@example.com",
            email_verified: false,
            created_at: "2026-12-13T00:00:00Z",
          },
          csrf_token: "csrf-1",
        })
      );

    render(
      <AuthProvider>
        <LoginPage />
      </AuthProvider>
    );

    fireEvent.change(screen.getByLabelText("Email Address"), { target: { value: "alice@example.com" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "wrongpass" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign In" }));

    const alertEl = await screen.findByRole("alert");
    expect(alertEl.textContent).toContain("Invalid email or password.");

    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "CorrectPass123!" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign In" }));

    await waitFor(() => {
      expect(pushMock).toHaveBeenCalledWith("/");
    });
  });

  it("SignupPage validates password length and displays 409 duplicate email error", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonRes({ detail: { code: "UNAUTHENTICATED", message: "Auth required." } }, 401))
      .mockResolvedValueOnce(jsonRes({ detail: { code: "EMAIL_ALREADY_EXISTS", message: "An account with this email already exists." } }, 409));

    render(
      <AuthProvider>
        <SignupPage />
      </AuthProvider>
    );

    fireEvent.change(screen.getByLabelText("Full Name"), { target: { value: "Alice" } });
    fireEvent.change(screen.getByLabelText("Email Address"), { target: { value: "alice@example.com" } });
    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "short" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign Up" }));

    const lengthAlert = await screen.findByRole("alert");
    expect(lengthAlert.textContent).toContain("Password must be at least 8 characters long.");

    fireEvent.change(screen.getByLabelText("Password"), { target: { value: "ValidPassword1!" } });
    fireEvent.click(screen.getByRole("button", { name: "Sign Up" }));

    const dupAlert = await screen.findByRole("alert");
    expect(dupAlert.textContent).toContain("An account with this email already exists.");
  });

  it("AppSettingsModal Account tab supports profile update, explicit claim, and sign out", async () => {
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(
        jsonRes({
          user: {
            id: "u1",
            name: "Alice",
            email: "alice@example.com",
            email_verified: false,
            created_at: "2026-12-13T00:00:00Z",
          },
          csrf_token: "csrf-me",
        })
      )
      .mockResolvedValueOnce(
        jsonRes({
          user: {
            id: "u1",
            name: "Alice B",
            email: "alice@example.com",
            email_verified: false,
            created_at: "2026-12-13T00:00:00Z",
          },
        })
      )
      .mockResolvedValueOnce(jsonRes({ claimed_count: 3 }))
      .mockResolvedValueOnce(jsonRes({ status: "ok" }));

    const onClose = vi.fn();
    render(
      <AuthProvider>
        <AppSettingsModal open onClose={onClose} initialTab="account" />
      </AuthProvider>
    );

    const emailNode = await screen.findByText("alice@example.com");
    expect(emailNode).toBeTruthy();

    const nameInput = screen.getByLabelText("Account display name");
    fireEvent.change(nameInput, { target: { value: "Alice B" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => {
      expect(screen.getByText("Saved")).toBeTruthy();
    });

    const importBtn = screen.getByRole("button", { name: "Import guest meetings" }) as HTMLButtonElement;
    expect(importBtn.disabled).toBe(true);

    fireEvent.click(screen.getByRole("checkbox", { name: /I confirm I want to move/i }));
    expect(importBtn.disabled).toBe(false);
    fireEvent.click(importBtn);

    const imported = await screen.findByText("Imported 3 meetings into your account.");
    expect(imported).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Sign Out" }));
    await waitFor(() => {
      expect(onClose).toHaveBeenCalled();
    });
  });
});
