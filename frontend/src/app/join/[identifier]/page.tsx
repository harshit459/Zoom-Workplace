"use client";

import { use, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  Info,
  Mic,
  MicOff,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Video,
  VideoOff,
  X,
} from "lucide-react";
import { ApiClientError, joinMeeting, lookupMeeting } from "@/lib/api";
import { formatLocalDateTime, formatMeetingCode, getInitials } from "@/lib/formatters";
import {
  ensureUniqueTabSession,
  getHostSecret,
  getOrCreateClientSessionId,
  getJoinProof,
  getStoredDisplayName,
  hasHostSecret,
  recordJoinSuccess,
  rotateClientSessionId,
  saveJoinSession,
  setStoredDisplayName,
} from "@/lib/storage";
import type { MeetingLookupResponse } from "@/types/meeting";
import { AppShell } from "@/components/layout/AppShell";
import { Button, buttonClassNames } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { StatusBadge } from "@/components/ui/Badge";

export default function PreJoinPage({
  params,
  searchParams,
}: {
  params: Promise<{ identifier: string }>;
  searchParams?: Promise<{ intent?: string; mute?: string; video?: string }>;
}) {
  const { identifier } = use(params);
  const resolvedSearch = searchParams ? use(searchParams) : {};
  const decodedIdentifier = decodeURIComponent(identifier);
  const router = useRouter();

  const [hostMode, setHostMode] = useState(resolvedSearch?.intent === "host");
  const [sessionReady, setSessionReady] = useState(false);
  const [lookup, setLookup] = useState<MeetingLookupResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [lookupError, setLookupError] = useState<{ code: string; message: string } | null>(null);

  const [displayName, setDisplayName] = useState("Guest");
  const [muted, setMuted] = useState(resolvedSearch?.mute === "1");
  const [videoOn, setVideoOn] = useState(resolvedSearch?.video !== "0");
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);

  const [mediaError, setMediaError] = useState<string | null>(null);
  const [audioDevices, setAudioDevices] = useState<MediaDeviceInfo[]>([]);
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedAudioId, setSelectedAudioId] = useState("");
  const [selectedVideoId, setSelectedVideoId] = useState("");
  const [alwaysShowPreview, setAlwaysShowPreview] = useState(true);
  const [backgroundsNotice, setBackgroundsNotice] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const stopMediaTracks = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const fetchLookup = useCallback(
    async (withHostIntent: boolean) => {
      setLoading(true);
      setLookupError(null);
      try {
        // Step 1: Always perform public lookup first
        const initial = await lookupMeeting(decodedIdentifier);
        // Step 2: Only if explicit host intent is active AND localStorage has secret for meeting_code
        if (withHostIntent && initial.status === "scheduled" && !initial.can_join) {
          const secret = getHostSecret(initial.meeting_code);
          if (secret) {
            const hostLookup = await lookupMeeting(decodedIdentifier, secret);
            setLookup(hostLookup);
            return;
          }
        }
        setLookup(initial);
      } catch (err) {
        if (err instanceof ApiClientError) {
          setLookupError({ code: err.code, message: err.message });
        } else {
          setLookupError({
            code: "NETWORK_ERROR",
            message: "Unable to connect to the meeting server.",
          });
        }
      } finally {
        setLoading(false);
      }
    },
    [decodedIdentifier]
  );

  useEffect(() => {
    let active = true;
    setSessionReady(false);
    setDisplayName(getStoredDisplayName());
    const guard = ensureUniqueTabSession();
    guard.ready
      .then(() => {
        if (active) setSessionReady(true);
      })
      .catch(() => {
        if (active) setSessionReady(true);
      });
    fetchLookup(hostMode);
    return () => {
      active = false;
      guard.cleanup();
    };
  }, [fetchLookup, hostMode]);

  useEffect(() => {
    if (!lookup || !lookup.can_join) {
      stopMediaTracks();
      return;
    }

    if (!videoOn) {
      stopMediaTracks();
      return;
    }

    let cancelled = false;
    async function startPreview() {
      if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
        setMediaError("Camera preview is unavailable in this browser.");
        return;
      }
      try {
        setMediaError(null);
        const stream = await navigator.mediaDevices.getUserMedia({
          video: selectedVideoId ? { deviceId: { exact: selectedVideoId } } : true,
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
        try {
          const all = await navigator.mediaDevices.enumerateDevices();
          if (!cancelled) {
            setAudioDevices(all.filter((d) => d.kind === "audioinput"));
            setVideoDevices(all.filter((d) => d.kind === "videoinput"));
          }
        } catch {
          // Device enumeration optional
        }
      } catch (err) {
        if (cancelled) return;
        const name = err instanceof DOMException ? err.name : "";
        if (name === "NotAllowedError" || name === "PermissionDeniedError") {
          setMediaError("Camera permission was denied. You can still join with video off.");
        } else {
          setMediaError("No camera device detected. Joining with avatar fallback.");
        }
        setVideoOn(false);
      }
    }

    startPreview();

    return () => {
      cancelled = true;
      stopMediaTracks();
    };
  }, [lookup, videoOn, selectedVideoId, stopMediaTracks]);

  const handleJoin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lookup || !sessionReady) return;
    const trimmed = displayName.trim();
    if (!trimmed) {
      setJoinError("Please enter your display name before joining.");
      return;
    }

    setJoining(true);
    setJoinError(null);
    try {
      setStoredDisplayName(trimmed, "tab");
      const meetingCode = lookup.meeting_code;
      const explicitHostSecret = hostMode ? getHostSecret(meetingCode) : null;
      const attemptJoin = (sessionId: string) =>
        joinMeeting(
          meetingCode,
          {
            display_name: trimmed,
            client_session_id: sessionId,
            initial_muted: muted,
            initial_video_on: videoOn && !mediaError,
            // Rejoin credential + this tab's pending attempt (reused verbatim on retries).
            ...getJoinProof(meetingCode, sessionId),
          },
          explicitHostSecret
        );

      let clientSessionId = getOrCreateClientSessionId();
      let res;
      try {
        res = await attemptJoin(clientSessionId);
      } catch (err) {
        if (!(err instanceof ApiClientError) || err.code !== "PARTICIPANT_SESSION_CONFLICT") {
          throw err;
        }
        // This tab cannot prove ownership of its session ID (credential lost, or the ID belongs to
        // another tab). Never take that session over: start a fresh identity and join as new.
        clientSessionId = rotateClientSessionId();
        res = await attemptJoin(clientSessionId);
      }
      recordJoinSuccess(meetingCode, clientSessionId, res.rejoin_token);
      saveJoinSession(meetingCode, res);
      stopMediaTracks();
      router.push(`/room/${meetingCode}`);
    } catch (err) {
      if (err instanceof ApiClientError) {
        setJoinError(err.message);
      } else {
        setJoinError("Failed to join meeting. Please try again.");
      }
    } finally {
      setJoining(false);
    }
  };

  if (loading) {
    return (
      <AppShell>
        <div className="mx-auto max-w-[680px] px-4 py-16">
          <div className="h-[320px] animate-pulse rounded-[16px] border border-[#E5E7EB] bg-[#F7F8FA]" />
        </div>
      </AppShell>
    );
  }

  if (lookupError || !lookup) {
    return (
      <AppShell>
        <div className="mx-auto max-w-[460px] px-4 py-16 text-center">
          <div className="rounded-[16px] border border-[#E5E7EB] bg-white p-8 shadow-[0_4px_16px_rgba(0,0,0,0.06)]">
            <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-[#FEF2F2] text-[#E02828]">
              <AlertCircle className="h-6 w-6" />
            </span>
            <h1 className="mt-4 text-[18px] font-semibold text-[#131619]">
              Unable to Join Meeting
            </h1>
            <p className="mt-2 text-[14px] text-[#68687B]">
              {lookupError?.message ?? "This meeting could not be found."}
            </p>
            <div className="mt-6 flex justify-center gap-3">
              <Link href="/join" className={buttonClassNames({ variant: "outline" })}>
                Try Another ID
              </Link>
              <Link href="/" className={buttonClassNames({ variant: "primary" })}>
                Back to Home
              </Link>
            </div>
          </div>
        </div>
      </AppShell>
    );
  }

  const canResumeAsHost = !hostMode && hasHostSecret(lookup.meeting_code);

  if (!lookup.can_join) {
    return (
      <AppShell>
        <div className="mx-auto max-w-[480px] px-4 py-16 text-center">
          <div className="rounded-[16px] border border-[#E5E7EB] bg-white p-8 shadow-[0_4px_16px_rgba(0,0,0,0.06)]">
            <StatusBadge status={lookup.status} />
            <h1 className="mt-3 text-[20px] font-semibold text-[#131619]">{lookup.title}</h1>
            <p className="mt-2 text-[14px] text-[#68687B]">
              Waiting for the host ({lookup.host_display_name}) to start this meeting.
            </p>
            {lookup.scheduled_start_at && (
              <p className="mt-1 text-[13px] text-[#68687B]">
                Scheduled: {formatLocalDateTime(lookup.scheduled_start_at)}
              </p>
            )}
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              {canResumeAsHost && (
                <Button
                  onClick={() => {
                    setHostMode(true);
                  }}
                >
                  <ShieldCheck className="h-4 w-4" />
                  Resume as Host
                </Button>
              )}
              <Button variant="outline" onClick={() => fetchLookup(hostMode)}>
                <RefreshCw className="h-4 w-4" />
                Check Again
              </Button>
              <Link href="/" className={buttonClassNames({ variant: "secondary" })}>
                Back to Home
              </Link>
            </div>
          </div>
        </div>
      </AppShell>
    );
  }

  const joiningAsHost = hostMode && hasHostSecret(lookup.meeting_code);

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F2F4F7] p-3 sm:p-6">
      <form
        onSubmit={handleJoin}
        className="w-full max-w-[780px] overflow-hidden rounded-[12px] border border-[#E5E7EB] bg-white shadow-[0_12px_40px_rgba(0,0,0,0.08)]"
      >
        {/* Zoom-style window header */}
        <div className="flex h-[44px] items-center justify-between px-4">
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[5px] bg-[#0E72ED] text-[10px] font-bold text-white">
              Z
            </span>
            <h1 className="truncate text-[13px] font-medium text-[#131619]">
              {lookup.title}
            </h1>
            <StatusBadge status={lookup.status} />
          </div>
          <div className="flex items-center gap-2">
            {canResumeAsHost && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setHostMode(true)}
              >
                <ShieldCheck className="h-3.5 w-3.5 text-[#0E72ED]" />
                Resume as Host
              </Button>
            )}
            <Link
              href="/"
              aria-label="Close preview"
              className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[#68687B] transition-colors hover:bg-[#F2F4F7] hover:text-[#131619]"
            >
              <X className="h-4 w-4" />
            </Link>
          </div>
        </div>

        {/* Large 16:9 dark preview matching Zoom Workplace */}
        <div className="px-4 pb-3 pt-1">
          <div className="relative flex aspect-video items-center justify-center overflow-hidden rounded-[8px] bg-[#131619] text-white">
            {videoOn && !mediaError ? (
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="h-full w-full -scale-x-100 object-cover"
              />
            ) : (
              <div className="flex flex-col items-center gap-3 px-6 text-center">
                <span className="flex h-20 w-20 items-center justify-center rounded-[16px] bg-[#4B5563] text-[26px] font-semibold text-white">
                  {getInitials(displayName)}
                </span>
                <span className="text-[13px] text-[#A0A6B1]">
                  {mediaError ?? "Your camera is turned off"}
                </span>
              </div>
            )}

            {/* Centered floating dark translucent Audio | Video bar */}
            <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center overflow-hidden rounded-[8px] bg-[#1C1F24]/85 backdrop-blur-xs">
              <button
                type="button"
                onClick={() => setMuted((prev) => !prev)}
                className="flex w-[76px] flex-col items-center justify-center gap-0.5 py-2 text-[11px] font-medium text-white transition-colors hover:bg-white/10 cursor-pointer"
              >
                {muted ? (
                  <MicOff className="h-[18px] w-[18px] text-[#E02828]" />
                ) : (
                  <Mic className="h-[18px] w-[18px]" />
                )}
                <span>Audio</span>
              </button>
              <span className="h-7 w-px bg-white/15" aria-hidden="true" />
              <button
                type="button"
                onClick={() => setVideoOn((prev) => !prev)}
                className="flex w-[76px] flex-col items-center justify-center gap-0.5 py-2 text-[11px] font-medium text-white transition-colors hover:bg-white/10 cursor-pointer"
              >
                {videoOn && !mediaError ? (
                  <Video className="h-[18px] w-[18px]" />
                ) : (
                  <VideoOff className="h-[18px] w-[18px] text-[#E02828]" />
                )}
                <span>Video</span>
              </button>
            </div>

            {/* Bottom-right Backgrounds pill */}
            <button
              type="button"
              onClick={() => setBackgroundsNotice((prev) => !prev)}
              className="absolute bottom-3 right-3 flex items-center gap-1.5 rounded-[8px] bg-[#1C1F24]/85 px-3 py-2 text-[12px] font-medium text-white backdrop-blur-xs transition-colors hover:bg-white/15 cursor-pointer"
            >
              <Sparkles className="h-3.5 w-3.5" />
              <span>Backgrounds</span>
            </button>
          </div>

          {backgroundsNotice && (
            <p className="mt-2 text-[12px] text-[#68687B]">
              Virtual backgrounds and blur can be configured inside the meeting room under{" "}
              <span className="font-medium text-[#131619]">Video ^ → Choose Background...</span>
            </p>
          )}

          {/* Side-by-side white Audio & Video device dropdowns */}
          <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div className="relative flex items-center">
              <Mic className="pointer-events-none absolute left-3 h-4 w-4 text-[#68687B]" />
              <select
                value={selectedAudioId}
                onChange={(e) => setSelectedAudioId(e.target.value)}
                aria-label="Select microphone and speakers"
                className="h-[38px] w-full rounded-[8px] border border-[#D1D5DB] bg-white pl-9 pr-3 text-[13px] text-[#374151] focus:border-[#0E72ED] focus:outline-none"
              >
                {audioDevices.length === 0 ? (
                  <option value="">Built-in Microphone and Speakers</option>
                ) : (
                  audioDevices.map((d, idx) => (
                    <option key={d.deviceId || idx} value={d.deviceId}>
                      {d.label || `Microphone ${idx + 1}`}
                    </option>
                  ))
                )}
              </select>
            </div>
            <div className="relative flex items-center">
              <Video className="pointer-events-none absolute left-3 h-4 w-4 text-[#68687B]" />
              <select
                value={selectedVideoId}
                onChange={(e) => setSelectedVideoId(e.target.value)}
                aria-label="Select camera"
                className="h-[38px] w-full rounded-[8px] border border-[#D1D5DB] bg-white pl-9 pr-3 text-[13px] text-[#374151] focus:border-[#0E72ED] focus:outline-none"
              >
                {videoDevices.length === 0 ? (
                  <option value="">Integrated Camera</option>
                ) : (
                  videoDevices.map((d, idx) => (
                    <option key={d.deviceId || idx} value={d.deviceId}>
                      {d.label || `Camera ${idx + 1}`}
                    </option>
                  ))
                )}
              </select>
            </div>
          </div>

          {/* Compact Display Name input */}
          <div className="mt-3 flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-1 items-center gap-2">
              <label
                htmlFor="display-name-input"
                className="shrink-0 text-[12px] font-medium text-[#68687B]"
              >
                Display Name
              </label>
              <Input
                id="display-name-input"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                maxLength={60}
                placeholder="Enter your name"
                className="h-[34px] max-w-[260px] text-[13px]"
              />
            </div>
            <span className="text-[12px] text-[#68687B]">
              ID:{" "}
              <span className="tabular-nums font-medium text-[#131619]">
                {formatMeetingCode(lookup.meeting_code)}
              </span>
              {joiningAsHost ? " • Host" : " • Guest"}
            </span>
          </div>

          {joinError && (
            <div className="mt-3 rounded-[8px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-[13px] text-[#991B1B]">
              {joinError}
            </div>
          )}
        </div>

        {/* Bottom footer matching Zoom preview dialog */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E5E7EB] px-5 py-3.5">
          <label className="flex items-center gap-2 text-[13px] text-[#374151] cursor-pointer">
            <input
              type="checkbox"
              checked={alwaysShowPreview}
              onChange={(e) => setAlwaysShowPreview(e.target.checked)}
              className="h-4 w-4 rounded border-[#CDD2D9] accent-[#0E72ED]"
            />
            <span>Always show this preview when joining</span>
            <Info className="h-3.5 w-3.5 text-[#8A9099]" />
          </label>

          <Button
            type="submit"
            disabled={!sessionReady || !displayName.trim() || joining}
            className="h-[38px] min-w-[144px] rounded-[8px] px-6 text-[14px] font-semibold"
          >
            {!sessionReady
              ? "Preparing session..."
              : joining
                ? "Joining..."
                : joiningAsHost
                  ? "Start"
                  : "Join"}
          </Button>
        </div>
      </form>
    </div>
  );
}
