"use client";

import { useEffect, useState } from "react";
import { Check, HeadphoneOff, Headphones, Settings as SettingsIcon, Video, X } from "lucide-react";
import { clsx } from "clsx";
import { getStoredDisplayName, setStoredDisplayName } from "@/lib/storage";
import { Input } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";

type SettingsTab = "general" | "audio" | "video";

interface AppSettingsModalProps {
  open: boolean;
  onClose: () => void;
  onDisplayNameChange?: (name: string) => void;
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
}: AppSettingsModalProps) {
  const [tab, setTab] = useState<SettingsTab>("general");
  const [draftName, setDraftName] = useState("Guest");
  const [savedToast, setSavedToast] = useState(false);
  const [prefs, setPrefs] = useState<AppPrefs>({
    joinMuted: false,
    joinVideoOff: false,
    mirrorVideo: true,
  });

  useEffect(() => {
    if (!open) return;
    setDraftName(getStoredDisplayName());
    setPrefs(loadPrefs());
    setSavedToast(false);

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  const updatePref = <K extends keyof AppPrefs>(key: K, value: AppPrefs[K]) => {
    setPrefs((prev) => {
      const next = { ...prev, [key]: value };
      savePrefs(next);
      return next;
    });
  };

  const handleSaveName = (e: React.FormEvent) => {
    e.preventDefault();
    const saved = setStoredDisplayName(draftName);
    setDraftName(saved);
    onDisplayNameChange?.(saved);
    setSavedToast(true);
    setTimeout(() => setSavedToast(false), 2000);
  };

  const tabs: Array<{ id: SettingsTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: "general", label: "General", icon: SettingsIcon },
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
