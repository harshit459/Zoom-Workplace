"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Check,
  HeadphoneOff,
  Headphones,
  LogOut,
  Settings as SettingsIcon,
  User as UserIcon,
  Video,
  X,
} from "lucide-react";
import { clsx } from "clsx";
import { getStoredDisplayName, setStoredDisplayName } from "@/lib/storage";
import { ApiClientError } from "@/lib/api";
import { useAuth } from "@/contexts/AuthContext";
import { ClaimWorkspaceCard } from "@/components/auth/ClaimWorkspaceCard";
import { Input } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";

export type SettingsTab = "general" | "account" | "audio" | "video";

interface AppSettingsModalProps {
  open: boolean;
  onClose: () => void;
  onDisplayNameChange?: (name: string) => void;
  initialTab?: SettingsTab;
}

const PREFS_KEY = "velomeet_app_prefs";

interface AppPrefs {
  joinMuted: boolean;
  joinVideoOff: boolean;
  mirrorVideo: boolean;
}

function loadPrefs(): AppPrefs {
  if (typeof window === "undefined") {
    return { joinMuted: false, joinVideoOff: false, mirrorVideo: true };
  }
  try {
    const raw = window.localStorage.getItem(PREFS_KEY);
    if (!raw) return { joinMuted: false, joinVideoOff: false, mirrorVideo: true };
    const parsed = JSON.parse(raw) as Partial<AppPrefs>;
    return {
      joinMuted: Boolean(parsed.joinMuted),
      joinVideoOff: Boolean(parsed.joinVideoOff),
      mirrorVideo: parsed.mirrorVideo !== false,
    };
  } catch {
    return { joinMuted: false, joinVideoOff: false, mirrorVideo: true };
  }
}

function savePrefs(prefs: AppPrefs): void {
  try {
    window.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage failures
  }
}

export function AppSettingsModal({
  open,
  onClose,
  onDisplayNameChange,
  initialTab = "general",
}: AppSettingsModalProps) {
  const router = useRouter();
  const { user, isAuthenticated, updateName, changeAccountPassword, signOut } = useAuth();
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const [draftName, setDraftName] = useState("Guest");
  const [savedToast, setSavedToast] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [profileBusy, setProfileBusy] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [pwBusy, setPwBusy] = useState(false);
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwSaved, setPwSaved] = useState(false);
  const [prefs, setPrefs] = useState<AppPrefs>({
    joinMuted: false,
    joinVideoOff: false,
    mirrorVideo: true,
  });

  useEffect(() => {
    if (!open) return;
    setTab(initialTab);
    setDraftName(user?.name || getStoredDisplayName());
    setPrefs(loadPrefs());
    setSavedToast(false);
    setProfileError(null);
    setCurrentPassword("");
    setNewPassword("");
    setPwError(null);
    setPwSaved(false);

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose, initialTab, user?.name]);

  if (!open) return null;

  const updatePref = <K extends keyof AppPrefs>(key: K, value: AppPrefs[K]) => {
    setPrefs((prev) => {
      const next = { ...prev, [key]: value };
      savePrefs(next);
      return next;
    });
  };

  const handleSaveName = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileError(null);
    if (isAuthenticated) {
      setProfileBusy(true);
      try {
        const updated = await updateName(draftName.trim());
        setDraftName(updated.name);
        onDisplayNameChange?.(updated.name);
        setSavedToast(true);
        setTimeout(() => setSavedToast(false), 2000);
      } catch (err) {
        setProfileError(
          err instanceof ApiClientError ? err.message : "Unable to update profile."
        );
      } finally {
        setProfileBusy(false);
      }
      return;
    }
    const saved = setStoredDisplayName(draftName);
    setDraftName(saved);
    onDisplayNameChange?.(saved);
    setSavedToast(true);
    setTimeout(() => setSavedToast(false), 2000);
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwError(null);
    setPwSaved(false);
    if (newPassword.length < 8) {
      setPwError("New password must be at least 8 characters long.");
      return;
    }
    setPwBusy(true);
    try {
      await changeAccountPassword(currentPassword, newPassword);
      setCurrentPassword("");
      setNewPassword("");
      setPwSaved(true);
    } catch (err) {
      setPwError(
        err instanceof ApiClientError ? err.message : "Unable to update password."
      );
    } finally {
      setPwBusy(false);
    }
  };

  const handleSignOut = async () => {
    await signOut();
    onClose();
    router.push("/welcome");
  };

  const tabs: Array<{ id: SettingsTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: "general", label: "General", icon: SettingsIcon },
    { id: "account", label: "Account", icon: UserIcon },
    { id: "audio", label: "Audio", icon: Headphones },
    { id: "video", label: "Video", icon: Video },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Settings"
        className="flex h-[460px] max-h-[90dvh] w-full max-w-[680px] flex-col overflow-hidden rounded-[12px] border border-[#E5E7EB] bg-white shadow-[0_20px_60px_rgba(0,0,0,0.18)]"
      >
        {/* Modal Header */}
        <div className="flex h-[54px] shrink-0 items-center justify-between border-b border-[#E5E7EB] px-5">
          <h2 className="text-[17px] font-semibold text-[#131619]">Settings</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="flex h-8 w-8 items-center justify-center rounded-[8px] text-[#6E7680] transition-colors hover:bg-[#F2F4F7] hover:text-[#131619] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body: Left Tabs + Right Panel (Matches Zoom Web Settings) */}
        <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
          <div
            role="tablist"
            aria-label="Settings"
            className="flex shrink-0 gap-1 overflow-x-auto border-b border-[#E5E7EB] bg-[#F7F8FA] p-2.5 sm:w-[176px] sm:flex-col sm:border-b-0 sm:border-r sm:p-3"
          >
            {tabs.map((t) => {
              const Icon = t.icon;
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setTab(t.id)}
                  className={clsx(
                    "flex shrink-0 items-center gap-2.5 rounded-[8px] px-3 py-2 text-[13px] font-medium transition-colors cursor-pointer",
                    active
                      ? "bg-[#0B5CFF] text-white"
                      : "text-[#374151] hover:bg-[#E7EAEE]"
                  )}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{t.label}</span>
                </button>
              );
            })}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-5 sm:p-6">
            {tab === "general" && (
              <div className="space-y-5">
                <form onSubmit={handleSaveName} className="space-y-2.5">
                  <label className="block text-[13px] font-semibold text-[#131619]">
                    Default display name
                  </label>
                  <p className="text-[12px] text-[#6E7680]">
                    Used automatically when you create or join meetings in this browser.
                  </p>
                  <div className="flex items-center gap-2 pt-1">
                    <Input
                      value={draftName}
                      onChange={(e) => setDraftName(e.target.value)}
                      maxLength={60}
                      placeholder="Enter display name"
                    />
                    <Button type="submit" size="sm" className="shrink-0">
                      {savedToast ? (
                        <>
                          <Check className="h-3.5 w-3.5" />
                          Saved
                        </>
                      ) : (
                        "Save"
                      )}
                    </Button>
                  </div>
                </form>

                <div className="border-t border-[#EEF0F3] pt-4">
                  <h3 className="text-[13px] font-semibold text-[#131619]">
                    Browser experience
                  </h3>
                  <p className="mt-1 text-[12px] text-[#6E7680]">
                    Meetings always open directly in your browser using your local workspace history.
                  </p>
                </div>
              </div>
            )}

            {tab === "account" && (
              <div className="space-y-5">
                {!isAuthenticated || !user ? (
                  <div className="rounded-[10px] border border-[#E5E7EB] bg-[#F7F8FA] p-5">
                    <h3 className="text-[14px] font-semibold text-[#131619]">
                      Using Guest Mode
                    </h3>
                    <p className="mt-1 text-[12.5px] leading-relaxed text-[#6E7680]">
                      You can continue using Zoom Workplace as a guest, or sign in to sync your meetings across devices.
                    </p>
                    <div className="mt-4 flex flex-wrap gap-2">
                      <Link
                        href="/login"
                        onClick={onClose}
                        className="inline-flex h-[34px] items-center justify-center rounded-[8px] bg-[#0E72ED] px-4 text-[13px] font-medium text-white hover:bg-[#0B5CFF]"
                      >
                        Sign In
                      </Link>
                      <Link
                        href="/signup"
                        onClick={onClose}
                        className="inline-flex h-[34px] items-center justify-center rounded-[8px] border border-[#D1D5DB] bg-white px-4 text-[13px] font-medium text-[#131619] hover:bg-[#F2F4F7]"
                      >
                        Create Account
                      </Link>
                    </div>
                  </div>
                ) : (
                  <>
                    <form onSubmit={handleSaveName} className="space-y-2.5">
                      <h3 className="text-[13px] font-semibold text-[#131619]">
                        Profile
                      </h3>
                      <p className="text-[12px] text-[#6E7680]">{user.email}</p>
                      <div className="flex items-center gap-2 pt-1">
                        <Input
                          value={draftName}
                          onChange={(e) => setDraftName(e.target.value)}
                          maxLength={60}
                          placeholder="Your name"
                          aria-label="Account display name"
                        />
                        <Button type="submit" size="sm" className="shrink-0" disabled={profileBusy}>
                          {savedToast ? (
                            <>
                              <Check className="h-3.5 w-3.5" />
                              Saved
                            </>
                          ) : profileBusy ? (
                            "Saving…"
                          ) : (
                            "Save"
                          )}
                        </Button>
                      </div>
                      {profileError && (
                        <p role="alert" className="text-[12px] text-[#E02828]">
                          {profileError}
                        </p>
                      )}
                    </form>

                    <form
                      onSubmit={handleChangePassword}
                      className="space-y-2.5 border-t border-[#EEF0F3] pt-4"
                    >
                      <h3 className="text-[13px] font-semibold text-[#131619]">
                        Change Password
                      </h3>
                      <div className="grid gap-2 sm:grid-cols-2">
                        <Input
                          type="password"
                          autoComplete="current-password"
                          value={currentPassword}
                          onChange={(e) => setCurrentPassword(e.target.value)}
                          placeholder="Current password"
                          aria-label="Current password"
                          required
                        />
                        <Input
                          type="password"
                          autoComplete="new-password"
                          value={newPassword}
                          onChange={(e) => setNewPassword(e.target.value)}
                          placeholder="New password (min 8 chars)"
                          aria-label="New password"
                          required
                        />
                      </div>
                      {pwError && (
                        <p role="alert" className="text-[12px] text-[#E02828]">
                          {pwError}
                        </p>
                      )}
                      {pwSaved && (
                        <p className="text-[12px] font-medium text-[#15803D]">
                          Password updated. Other active sessions were signed out.
                        </p>
                      )}
                      <Button type="submit" size="sm" variant="secondary" disabled={pwBusy}>
                        {pwBusy ? "Updating…" : "Update Password"}
                      </Button>
                    </form>

                    <div className="border-t border-[#EEF0F3] pt-4">
                      <ClaimWorkspaceCard />
                    </div>

                    <div className="flex justify-end border-t border-[#EEF0F3] pt-4">
                      <Button
                        type="button"
                        size="sm"
                        variant="secondary"
                        onClick={handleSignOut}
                        className="text-[#E02828]"
                      >
                        <LogOut className="h-3.5 w-3.5" />
                        Sign Out
                      </Button>
                    </div>
                  </>
                )}
              </div>
            )}

            {tab === "audio" && (
              <div className="space-y-4">
                <div>
                  <h3 className="text-[13px] font-semibold text-[#131619]">
                    Microphone preferences
                  </h3>
                  <p className="mt-1 text-[12px] text-[#6E7680]">
                    You can switch microphones and speakers anytime on the Pre-Join screen or inside a meeting.
                  </p>
                </div>

                <label className="flex cursor-pointer items-center justify-between gap-4 rounded-[10px] border border-[#E5E7EB] p-3.5 hover:bg-[#F7F8FA]">
                  <span className="flex items-center gap-2.5 text-[13px] text-[#131619]">
                    <HeadphoneOff className="h-4 w-4 text-[#6E7680]" />
                    Mute my microphone when joining a meeting
                  </span>
                  <input
                    type="checkbox"
                    checked={prefs.joinMuted}
                    onChange={(e) => updatePref("joinMuted", e.target.checked)}
                    className="h-4 w-4 accent-[#0B5CFF]"
                  />
                </label>
              </div>
            )}

            {tab === "video" && (
              <div className="space-y-4">
                <div>
                  <h3 className="text-[13px] font-semibold text-[#131619]">
                    Camera preferences
                  </h3>
                  <p className="mt-1 text-[12px] text-[#6E7680]">
                    Configure your default camera behavior before entering a meeting room.
                  </p>
                </div>

                <label className="flex cursor-pointer items-center justify-between gap-4 rounded-[10px] border border-[#E5E7EB] p-3.5 hover:bg-[#F7F8FA]">
                  <span className="text-[13px] text-[#131619]">
                    Turn off my video when joining a meeting
                  </span>
                  <input
                    type="checkbox"
                    checked={prefs.joinVideoOff}
                    onChange={(e) => updatePref("joinVideoOff", e.target.checked)}
                    className="h-4 w-4 accent-[#0B5CFF]"
                  />
                </label>

                <label className="flex cursor-pointer items-center justify-between gap-4 rounded-[10px] border border-[#E5E7EB] p-3.5 hover:bg-[#F7F8FA]">
                  <span className="text-[13px] text-[#131619]">
                    Mirror my video preview
                  </span>
                  <input
                    type="checkbox"
                    checked={prefs.mirrorVideo}
                    onChange={(e) => updatePref("mirrorVideo", e.target.checked)}
                    className="h-4 w-4 accent-[#0B5CFF]"
                  />
                </label>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
