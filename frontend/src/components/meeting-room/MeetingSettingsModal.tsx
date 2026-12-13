"use client";

import { useEffect, useState } from "react";
import { Mic, Sparkles, Video, Volume2, X } from "lucide-react";
import {
  VIRTUAL_BACKGROUND_PRESETS,
  type VideoEffectConfig,
} from "@/lib/videoEffects";

export type SettingsTab = "audio" | "video" | "background";

interface MeetingSettingsModalProps {
  open: boolean;
  initialTab?: SettingsTab;
  audioDevices: MediaDeviceInfo[];
  speakerDevices: MediaDeviceInfo[];
  videoDevices: MediaDeviceInfo[];
  selectedAudioDeviceId: string;
  selectedSpeakerDeviceId: string;
  selectedVideoDeviceId: string;
  mirrorVideo: boolean;
  showSelfView: boolean;
  hideNonVideo: boolean;
  currentEffect: VideoEffectConfig;
  livekitEnabled: boolean;
  onSelectAudioDevice: (id: string) => void;
  onSelectSpeakerDevice: (id: string) => void;
  onSelectVideoDevice: (id: string) => void;
  onToggleMirrorVideo: () => void;
  onToggleShowSelfView: () => void;
  onToggleHideNonVideo: () => void;
  onSelectEffect: (effect: VideoEffectConfig) => Promise<boolean> | void;
  onClose: () => void;
}

const PRESET_BACKGROUNDS: Array<{
  id: string;
  label: string;
  effect: VideoEffectConfig;
  style?: React.CSSProperties;
  previewClass: string;
}> = [
  { id: "none", label: "None", effect: { mode: "none" }, previewClass: "bg-[#22252A]" },
  { id: "blur", label: "Blur", effect: { mode: "blur" }, previewClass: "bg-[#374151]" },
  ...VIRTUAL_BACKGROUND_PRESETS.map((preset) => ({
    id: preset.id,
    label: preset.label,
    effect: { mode: "virtual" as const, presetId: preset.id },
    style: { backgroundColor: preset.color },
    previewClass: "",
  })),
];

function SettingSwitch({
  label,
  checked,
  onToggle,
}: {
  label: string;
  checked: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={onToggle}
      className="flex w-full items-center justify-between rounded-[8px] px-2.5 py-2 text-[13px] text-[#E5E7EB] hover:bg-[#2D3138] cursor-pointer"
    >
      <span>{label}</span>
      <span
        className={`inline-flex h-[20px] w-[36px] shrink-0 items-center rounded-full p-0.5 transition-colors ${
          checked ? "bg-[#0E72ED] justify-end" : "bg-[#68687B] justify-start"
        }`}
      >
        <span className="h-4 w-4 rounded-full bg-white" />
      </span>
    </button>
  );
}

export function MeetingSettingsModal({
  open,
  initialTab = "audio",
  audioDevices,
  speakerDevices,
  videoDevices,
  selectedAudioDeviceId,
  selectedSpeakerDeviceId,
  selectedVideoDeviceId,
  mirrorVideo,
  showSelfView,
  hideNonVideo,
  currentEffect,
  livekitEnabled,
  onSelectAudioDevice,
  onSelectSpeakerDevice,
  onSelectVideoDevice,
  onToggleMirrorVideo,
  onToggleShowSelfView,
  onToggleHideNonVideo,
  onSelectEffect,
  onClose,
}: MeetingSettingsModalProps) {
  const [activeTab, setActiveTab] = useState<SettingsTab>(initialTab);
  const [speakerTestNotice, setSpeakerTestNotice] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
    }
  }, [open, initialTab]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const playSpeakerTest = () => {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) {
        setSpeakerTestNotice("AudioContext unavailable in this browser.");
        return;
      }
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(523.25, ctx.currentTime);
      osc.frequency.setValueAtTime(659.25, ctx.currentTime + 0.16);
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.4);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.42);
      setSpeakerTestNotice("Playing test tone...");
      setTimeout(() => {
        setSpeakerTestNotice(null);
        void ctx.close();
      }, 600);
    } catch {
      setSpeakerTestNotice("Unable to play speaker test.");
    }
  };

  const tabs: Array<{ id: SettingsTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: "audio", label: "Audio", icon: Mic },
    { id: "video", label: "Video", icon: Video },
    { id: "background", label: "Background", icon: Sparkles },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Meeting settings"
        className="flex h-[460px] max-h-[90dvh] w-full max-w-[660px] flex-col overflow-hidden rounded-[12px] border border-[#2D3138] bg-[#1C1F24] text-white shadow-[0_20px_50px_rgba(0,0,0,0.65)]"
      >
        <div className="flex h-[48px] shrink-0 items-center justify-between border-b border-[#2D3138] px-5">
          <h2 className="text-[15px] font-semibold">Settings</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[#A0A6B1] hover:bg-[#2D3138] hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
          {/* Left Navigation Rail */}
          <nav
            aria-label="Settings categories"
            className="flex shrink-0 gap-1 border-b border-[#2D3138] bg-[#181A1F] p-2 sm:w-[176px] sm:flex-col sm:border-b-0 sm:border-r"
          >
            {tabs.map(({ id, label, icon: Icon }) => {
              const active = activeTab === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setActiveTab(id)}
                  className={`flex items-center gap-2.5 rounded-[8px] px-3 py-2 text-[13px] font-medium transition-colors cursor-pointer ${
                    active
                      ? "bg-[#0E72ED] text-white"
                      : "text-[#D1D5DB] hover:bg-[#2D3138]"
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{label}</span>
                </button>
              );
            })}
          </nav>

          {/* Content Panel */}
          <div className="min-h-0 flex-1 overflow-y-auto p-5">
            {activeTab === "audio" && (
              <div className="space-y-5">
                <div>
                  <label className="mb-1.5 block text-[12px] font-semibold text-[#D1D5DB]">
                    Speaker
                  </label>
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                    <select
                      value={selectedSpeakerDeviceId}
                      onChange={(e) => onSelectSpeakerDevice(e.target.value)}
                      aria-label="Select speaker"
                      className="h-[36px] flex-1 rounded-[8px] border border-[#2D3138] bg-[#131619] px-3 text-[13px] text-white focus:border-[#0E72ED] focus:outline-none"
                    >
                      {speakerDevices.length === 0 ? (
                        <option value="">Default system speaker</option>
                      ) : (
                        speakerDevices.map((d, idx) => (
                          <option key={d.deviceId || idx} value={d.deviceId}>
                            {d.label || `Speaker ${idx + 1}`}
                          </option>
                        ))
                      )}
                    </select>
                    <button
                      type="button"
                      onClick={playSpeakerTest}
                      className="flex h-[36px] shrink-0 items-center justify-center gap-1.5 rounded-[8px] border border-[#3A3F47] bg-[#22252A] px-3 text-[12px] font-medium text-[#60A5FA] hover:bg-[#2D3138] cursor-pointer"
                    >
                      <Volume2 className="h-3.5 w-3.5" />
                      {speakerTestNotice ?? "Test Speaker"}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-[12px] font-semibold text-[#D1D5DB]">
                    Microphone
                  </label>
                  <select
                    value={selectedAudioDeviceId}
                    onChange={(e) => onSelectAudioDevice(e.target.value)}
                    aria-label="Select microphone"
                    className="h-[36px] w-full rounded-[8px] border border-[#2D3138] bg-[#131619] px-3 text-[13px] text-white focus:border-[#0E72ED] focus:outline-none"
                  >
                    {audioDevices.length === 0 ? (
                      <option value="">Default system microphone</option>
                    ) : (
                      audioDevices.map((d, idx) => (
                        <option key={d.deviceId || idx} value={d.deviceId}>
                          {d.label || `Microphone ${idx + 1}`}
                        </option>
                      ))
                    )}
                  </select>
                </div>
              </div>
            )}

            {activeTab === "video" && (
              <div className="space-y-4">
                <div>
                  <label className="mb-1.5 block text-[12px] font-semibold text-[#D1D5DB]">
                    Camera
                  </label>
                  <select
                    value={selectedVideoDeviceId}
                    onChange={(e) => onSelectVideoDevice(e.target.value)}
                    aria-label="Select camera"
                    className="h-[36px] w-full rounded-[8px] border border-[#2D3138] bg-[#131619] px-3 text-[13px] text-white focus:border-[#0E72ED] focus:outline-none"
                  >
                    {videoDevices.length === 0 ? (
                      <option value="">Default system camera</option>
                    ) : (
                      videoDevices.map((d, idx) => (
                        <option key={d.deviceId || idx} value={d.deviceId}>
                          {d.label || `Camera ${idx + 1}`}
                        </option>
                      ))
                    )}
                  </select>
                </div>

                <div className="border-t border-[#2D3138] pt-3 space-y-1">
                  <div className="px-2.5 pb-1 text-[11px] font-semibold uppercase tracking-wider text-[#A0A6B1]">
                    My Video &amp; Meetings
                  </div>
                  <SettingSwitch
                    label="Mirror my video"
                    checked={mirrorVideo}
                    onToggle={onToggleMirrorVideo}
                  />
                  <SettingSwitch
                    label="Hide Self View"
                    checked={!showSelfView}
                    onToggle={onToggleShowSelfView}
                  />
                  <SettingSwitch
                    label="Hide non-video participants"
                    checked={hideNonVideo}
                    onToggle={onToggleHideNonVideo}
                  />
                </div>
              </div>
            )}

            {activeTab === "background" && (
              <div className="space-y-3">
                <p className="text-[12px] text-[#A0A6B1]">
                  {livekitEnabled
                    ? "Choose a background effect for your local camera preview."
                    : "Background effects require an active LiveKit Cloud video session."}
                </p>
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                  {PRESET_BACKGROUNDS.map((preset) => {
                    const isActive =
                      currentEffect.mode === preset.effect.mode &&
                      (preset.effect.mode !== "virtual" ||
                        currentEffect.presetId === preset.effect.presetId);
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => void onSelectEffect(preset.effect)}
                        className={`flex flex-col items-center gap-1.5 rounded-[10px] border p-2 text-[12px] transition-colors cursor-pointer ${
                          isActive
                            ? "border-[#0E72ED] bg-[#0E72ED]/15 text-white"
                            : "border-[#2D3138] bg-[#22252A] text-[#D1D5DB] hover:bg-[#2D3138]"
                        }`}
                      >
                        <span
                          style={preset.style}
                          className={`h-14 w-full rounded-[6px] ${preset.previewClass}`}
                        />
                        <span>{preset.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
