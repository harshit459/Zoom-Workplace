"use client";

import { use, useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertCircle, Mic, MicOff, RefreshCw, ShieldCheck, Video, VideoOff } from "lucide-react";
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
  searchParams?: Promise<{ intent?: string }>;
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
  const [muted, setMuted] = useState(false);
  const [videoOn, setVideoOn] = useState(true);
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);

  const [mediaError, setMediaError] = useState<string | null>(null);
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
          video: true,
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
  }, [lookup, videoOn, stopMediaTracks]);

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
    <AppShell>
      <div className="mx-auto max-w-[820px] px-4 py-8 md:py-12">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-[22px] font-semibold text-[#131619]">{lookup.title}</h1>
              <StatusBadge status={lookup.status} />
            </div>
            <p className="mt-1 text-[13px] text-[#68687B]">
              Meeting ID:{" "}
              <span className="tabular-nums font-medium text-[#131619]">
                {formatMeetingCode(lookup.meeting_code)}
              </span>{" "}
              • Host: {lookup.host_display_name}
              {joiningAsHost ? " • Joining as Host" : " • Joining as Guest"}
            </p>
          </div>
          {canResumeAsHost && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => setHostMode(true)}
            >
              <ShieldCheck className="h-3.5 w-3.5 text-[#0E72ED]" />
              Resume as Host
            </Button>
          )}
        </div>

        <div className="grid grid-cols-1 gap-6 md:grid-cols-12">
          {/* Camera Preview Box */}
          <div className="md:col-span-7">
            <div className="relative flex aspect-video items-center justify-center overflow-hidden rounded-[16px] bg-[#131619] text-white">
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
                  <span className="flex h-20 w-20 items-center justify-center rounded-full bg-[#22252A] text-[24px] font-semibold text-white">
                    {getInitials(displayName)}
                  </span>
                  <span className="text-[13px] text-[#A0A6B1]">
                    {mediaError ?? "Your camera is turned off"}
                  </span>
                </div>
              )}

              {/* Preview Audio / Video Toggles */}
              <div className="absolute bottom-3.5 left-1/2 flex -translate-x-1/2 items-center gap-2.5 rounded-[12px] bg-[#1C1F24]/90 px-3 py-2">
                <button
                  type="button"
                  onClick={() => setMuted((prev) => !prev)}
                  className={`flex items-center gap-1.5 whitespace-nowrap rounded-[8px] px-3 py-1.5 text-[13px] font-medium transition-colors cursor-pointer ${
                    muted ? "bg-[#E02828] text-white" : "bg-[#2D3138] text-white hover:bg-[#3A3F47]"
                  }`}
                >
                  {muted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                  {muted ? "Muted" : "Mic On"}
                </button>
                <button
                  type="button"
                  onClick={() => setVideoOn((prev) => !prev)}
                  className={`flex items-center gap-1.5 whitespace-nowrap rounded-[8px] px-3 py-1.5 text-[13px] font-medium transition-colors cursor-pointer ${
                    !videoOn || mediaError
                      ? "bg-[#E02828] text-white"
                      : "bg-[#2D3138] text-white hover:bg-[#3A3F47]"
                  }`}
                >
                  {videoOn && !mediaError ? (
                    <Video className="h-4 w-4" />
                  ) : (
                    <VideoOff className="h-4 w-4" />
                  )}
                  {videoOn && !mediaError ? "Video On" : "Video Off"}
                </button>
              </div>
            </div>
          </div>

          {/* Join Form */}
          <form
            onSubmit={handleJoin}
            className="flex flex-col justify-between rounded-[16px] border border-[#E5E7EB] bg-[#F7F8FA] p-5 md:col-span-5"
          >
            <div className="space-y-4">
              <div>
                <label
                  htmlFor="display-name-input"
                  className="mb-1.5 block text-[14px] font-medium text-[#131619]"
                >
                  Your Display Name
                </label>
                <Input
                  id="display-name-input"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  maxLength={60}
                  placeholder="Enter your name"
                />
              </div>

              <div className="space-y-2.5 pt-1 text-[13px] text-[#131619]">
                <label className="flex items-center gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={muted}
                    onChange={(e) => setMuted(e.target.checked)}
                    className="h-4 w-4 rounded border-[#CDD2D9] accent-[#0E71EB]"
                  />
                  <span>Join with microphone muted</span>
                </label>
                <label className="flex items-center gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={!videoOn}
                    onChange={(e) => setVideoOn(!e.target.checked)}
                    className="h-4 w-4 rounded border-[#CDD2D9] accent-[#0E71EB]"
                  />
                  <span>Turn off my video</span>
                </label>
              </div>

              {joinError && (
                <div className="rounded-[10px] border border-[#FECACA] bg-[#FEF2F2] px-3 py-2 text-[13px] text-[#991B1B]">
                  {joinError}
                </div>
              )}
            </div>

            <div className="mt-6 space-y-2.5">
              <Button
                type="submit"
                disabled={!sessionReady || !displayName.trim() || joining}
                className="w-full text-[16px]"
              >
                {!sessionReady
                  ? "Preparing session..."
                  : joining
                    ? "Joining..."
                    : joiningAsHost && lookup.status === "scheduled"
                      ? "Start Meeting"
                      : "Join"}
              </Button>
              <Link
                href="/"
                className={buttonClassNames({ variant: "secondary", className: "w-full" })}
              >
                Cancel
              </Link>
            </div>
          </form>
        </div>
      </div>
    </AppShell>
  );
}
