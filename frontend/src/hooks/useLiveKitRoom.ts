"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ConnectionState,
  LocalVideoTrack,
  Participant,
  Room,
  RoomEvent,
  Track,
} from "livekit-client";
import type { LiveKitJoinInfo } from "@/types/meeting";
import {
  createCanvasVideoProcessor,
  isVideoEffectsSupported,
  type VideoEffectConfig,
} from "@/lib/videoEffects";

export interface ScreenShareInfo {
  participantIdentity: string;
  participantName: string;
  track: Track;
}

export interface CollectedRoomTracks {
  videoTracksByIdentity: Map<string, Track>;
  audioTracksByIdentity: Map<string, Track>;
  screenShare: ScreenShareInfo | null;
  isScreenSharing: boolean;
}

/**
 * Map a LiveKit identity to the VeloMeet participant ID.
 *
 * The backend issues generation-specific identities ("<participant_id>:<generation>") so stale
 * media connections can be removed without touching their replacement. The UI keys tiles,
 * audio and speaker indicators by participant ID, so the suffix is stripped here.
 */
export function participantIdFromIdentity(identity: string): string {
  const match = /^(.+):\d+$/.exec(identity);
  return match ? match[1] : identity;
}

/**
 * Collects camera, remote microphone, and screen-share tracks from a LiveKit Room.
 * Local participant microphone tracks are intentionally excluded so users never hear
 * their own microphone through local speakers.
 */
export function collectRoomTracks(room: Room): CollectedRoomTracks {
  const camMap = new Map<string, Track>();
  const audioMap = new Map<string, Track>();
  let activeScreen: ScreenShareInfo | null = null;

  const collectVisual = (p: Participant) => {
    const camPub = p.getTrackPublication(Track.Source.Camera);
    if (camPub?.track && !camPub.isMuted) {
      camMap.set(participantIdFromIdentity(p.identity), camPub.track);
    }
    const screenPub = p.getTrackPublication(Track.Source.ScreenShare);
    if (screenPub?.track && !screenPub.isMuted) {
      activeScreen = {
        participantIdentity: participantIdFromIdentity(p.identity),
        participantName: p.name || participantIdFromIdentity(p.identity),
        track: screenPub.track,
      };
    }
  };

  // Local participant: collect camera & screen-share only (never local microphone)
  collectVisual(room.localParticipant);

  // Remote participants: collect camera, screen-share, AND remote microphone tracks
  room.remoteParticipants.forEach((remote) => {
    collectVisual(remote);
    const micPub = remote.getTrackPublication(Track.Source.Microphone);
    if (micPub?.track && !micPub.isMuted) {
      audioMap.set(participantIdFromIdentity(remote.identity), micPub.track);
    }
  });

  const localScreen = room.localParticipant.getTrackPublication(Track.Source.ScreenShare);

  return {
    videoTracksByIdentity: camMap,
    audioTracksByIdentity: audioMap,
    screenShare: activeScreen,
    isScreenSharing: Boolean(localScreen?.track && !localScreen.isMuted),
  };
}

interface UseLiveKitRoomOptions {
  livekit: LiveKitJoinInfo | null;
  initialMuted: boolean;
  initialVideoOn: boolean;
  onMediaError?: (message: string) => void;
  onDataReceived?: (payload: unknown, senderIdentity?: string) => void;
}

export function useLiveKitRoom({
  livekit,
  initialMuted,
  initialVideoOn,
  onMediaError,
  onDataReceived,
}: UseLiveKitRoomOptions) {
  const roomRef = useRef<Room | null>(null);
  const onMediaErrorRef = useRef(onMediaError);
  onMediaErrorRef.current = onMediaError;
  const onDataReceivedRef = useRef(onDataReceived);
  onDataReceivedRef.current = onDataReceived;

  const livekitEnabled = Boolean(livekit?.enabled);
  const livekitUrl = livekit?.url ?? null;
  const livekitToken = livekit?.token ?? null;

  const [connectionState, setConnectionState] = useState<ConnectionState>(
    ConnectionState.Disconnected
  );
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [activeSpeakerIds, setActiveSpeakerIds] = useState<Set<string>>(new Set());
  const [videoTracksByIdentity, setVideoTracksByIdentity] = useState<Map<string, Track>>(
    () => new Map()
  );
  const [audioTracksByIdentity, setAudioTracksByIdentity] = useState<Map<string, Track>>(
    () => new Map()
  );
  const [screenShare, setScreenShare] = useState<ScreenShareInfo | null>(null);
  const [isScreenSharing, setIsScreenSharing] = useState(false);

  const [audioDevices, setAudioDevices] = useState<MediaDeviceInfo[]>([]);
  const [speakerDevices, setSpeakerDevices] = useState<MediaDeviceInfo[]>([]);
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedAudioDeviceId, setSelectedAudioDeviceId] = useState<string>("");
  const [selectedSpeakerDeviceId, setSelectedSpeakerDeviceId] = useState<string>("");
  const [selectedVideoDeviceId, setSelectedVideoDeviceId] = useState<string>("");
  const [videoEffect, setVideoEffect] = useState<VideoEffectConfig>({ mode: "none" });

  const isMediaReady = Boolean(
    livekitEnabled && connectionState === ConnectionState.Connected && roomRef.current
  );

  const refreshTracks = useCallback((room: Room) => {
    const collected = collectRoomTracks(room);
    setVideoTracksByIdentity(collected.videoTracksByIdentity);
    setAudioTracksByIdentity(collected.audioTracksByIdentity);
    setScreenShare(collected.screenShare);
    setIsScreenSharing(collected.isScreenSharing);
  }, []);

  const loadDevices = useCallback(async () => {
    if (typeof navigator === "undefined" || !navigator.mediaDevices?.enumerateDevices) return;
    try {
      const devices = await navigator.mediaDevices.enumerateDevices();
      setAudioDevices(devices.filter((d) => d.kind === "audioinput"));
      setSpeakerDevices(devices.filter((d) => d.kind === "audiooutput"));
      setVideoDevices(devices.filter((d) => d.kind === "videoinput"));
    } catch {
      // Ignore device enumeration failures
    }
  }, []);

  useEffect(() => {
    if (!livekitEnabled || !livekitUrl || !livekitToken) {
      setConnectionState(ConnectionState.Disconnected);
      setMediaError(null);
      setVideoTracksByIdentity(new Map());
      setAudioTracksByIdentity(new Map());
      setScreenShare(null);
      setIsScreenSharing(false);
      return;
    }

    let cancelled = false;
    const room = new Room({
      adaptiveStream: true,
      dynacast: true,
    });
    roomRef.current = room;
    setConnectionState(ConnectionState.Connecting);

    const sync = () => {
      if (!cancelled) refreshTracks(room);
    };

    room
      .on(RoomEvent.ConnectionStateChanged, (state) => {
        if (!cancelled) setConnectionState(state);
      })
      .on(RoomEvent.ParticipantConnected, sync)
      .on(RoomEvent.ParticipantDisconnected, sync)
      .on(RoomEvent.TrackPublished, sync)
      .on(RoomEvent.TrackUnpublished, sync)
      .on(RoomEvent.TrackSubscribed, sync)
      .on(RoomEvent.TrackUnsubscribed, sync)
      .on(RoomEvent.TrackMuted, sync)
      .on(RoomEvent.TrackUnmuted, sync)
      .on(RoomEvent.LocalTrackPublished, sync)
      .on(RoomEvent.LocalTrackUnpublished, sync)
      .on(RoomEvent.ActiveSpeakersChanged, (speakers) => {
        if (!cancelled) {
          setActiveSpeakerIds(new Set(speakers.map((s) => participantIdFromIdentity(s.identity))));
        }
      })
      .on(RoomEvent.DataReceived, (data, participant) => {
        if (cancelled) return;
        try {
          const decoded = new TextDecoder().decode(data);
          const parsed: unknown = JSON.parse(decoded);
          onDataReceivedRef.current?.(
            parsed,
            participant ? participantIdFromIdentity(participant.identity) : undefined
          );
        } catch {
          // Ignore malformed data packets
        }
      })
      .on(RoomEvent.Disconnected, () => {
        if (!cancelled) {
          setConnectionState(ConnectionState.Disconnected);
          setVideoTracksByIdentity(new Map());
          setAudioTracksByIdentity(new Map());
          setScreenShare(null);
          setIsScreenSharing(false);
        }
      });

    async function connect() {
      try {
        await room.connect(livekitUrl!, livekitToken!);
        if (cancelled) {
          await room.disconnect();
          return;
        }
        setConnectionState(ConnectionState.Connected);
        setMediaError(null);
        await loadDevices();

        try {
          await room.localParticipant.setMicrophoneEnabled(!initialMuted);
        } catch {
          const msg = "Microphone access denied or unavailable.";
          setMediaError(msg);
          onMediaErrorRef.current?.(msg);
        }

        try {
          await room.localParticipant.setCameraEnabled(initialVideoOn);
        } catch {
          const msg = "Camera access denied or unavailable.";
          setMediaError(msg);
          onMediaErrorRef.current?.(msg);
        }

        sync();
      } catch {
        if (!cancelled) {
          roomRef.current = null;
          setConnectionState(ConnectionState.Disconnected);
          const msg = "Unable to connect to LiveKit media server.";
          setMediaError(msg);
          onMediaErrorRef.current?.(msg);
        }
      }
    }

    connect();

    return () => {
      cancelled = true;
      roomRef.current = null;
      room.removeAllListeners();
      room.disconnect().catch(() => {});
    };
  }, [livekitEnabled, livekitUrl, livekitToken, initialMuted, initialVideoOn, refreshTracks, loadDevices]);

  const setMicEnabled = useCallback(
    async (enabled: boolean): Promise<boolean> => {
      // When LiveKit credentials are absent, allow WebSocket-only mute state toggling
      if (!livekitEnabled) return true;

      const room = roomRef.current;
      if (!room || connectionState !== ConnectionState.Connected) {
        const msg = "Media room is not connected. Cannot update microphone.";
        setMediaError(msg);
        onMediaErrorRef.current?.(msg);
        return false;
      }
      try {
        await room.localParticipant.setMicrophoneEnabled(enabled);
        setMediaError(null);
        return true;
      } catch {
        const msg = "Microphone permission denied or device unavailable.";
        setMediaError(msg);
        onMediaErrorRef.current?.(msg);
        return false;
      }
    },
    [livekitEnabled, connectionState]
  );

  const setCameraEnabled = useCallback(
    async (enabled: boolean): Promise<boolean> => {
      if (!livekitEnabled) return true;

      const room = roomRef.current;
      if (!room || connectionState !== ConnectionState.Connected) {
        const msg = "Media room is not connected. Cannot update camera.";
        setMediaError(msg);
        onMediaErrorRef.current?.(msg);
        return false;
      }
      try {
        await room.localParticipant.setCameraEnabled(enabled);
        setMediaError(null);
        refreshTracks(room);
        return true;
      } catch {
        const msg = "Camera permission denied or device unavailable.";
        setMediaError(msg);
        onMediaErrorRef.current?.(msg);
        return false;
      }
    },
    [livekitEnabled, connectionState, refreshTracks]
  );

  const switchAudioDevice = useCallback(
    async (deviceId: string): Promise<boolean> => {
      setSelectedAudioDeviceId(deviceId);
      const room = roomRef.current;
      if (!room || connectionState !== ConnectionState.Connected) return false;
      try {
        await room.switchActiveDevice("audioinput", deviceId);
        setMediaError(null);
        return true;
      } catch {
        const msg = "Unable to switch microphone device.";
        setMediaError(msg);
        onMediaErrorRef.current?.(msg);
        return false;
      }
    },
    [connectionState]
  );

  const switchSpeakerDevice = useCallback(
    async (deviceId: string): Promise<boolean> => {
      setSelectedSpeakerDeviceId(deviceId);
      const room = roomRef.current;
      if (!room || connectionState !== ConnectionState.Connected) return false;
      try {
        await room.switchActiveDevice("audiooutput", deviceId);
        setMediaError(null);
        return true;
      } catch {
        const msg = "Speaker selection is not supported in this browser.";
        setMediaError(msg);
        onMediaErrorRef.current?.(msg);
        return false;
      }
    },
    [connectionState]
  );

  const switchVideoDevice = useCallback(
    async (deviceId: string): Promise<boolean> => {
      setSelectedVideoDeviceId(deviceId);
      const room = roomRef.current;
      if (!room || connectionState !== ConnectionState.Connected) return false;
      try {
        await room.switchActiveDevice("videoinput", deviceId);
        setMediaError(null);
        return true;
      } catch {
        const msg = "Unable to switch camera device.";
        setMediaError(msg);
        onMediaErrorRef.current?.(msg);
        return false;
      }
    },
    [connectionState]
  );

  const toggleScreenShare = useCallback(async () => {
    if (!livekitEnabled) return;
    const room = roomRef.current;
    if (!room || connectionState !== ConnectionState.Connected) {
      const msg = "Media room is not connected. Cannot share screen.";
      setMediaError(msg);
      onMediaErrorRef.current?.(msg);
      return;
    }
    try {
      await room.localParticipant.setScreenShareEnabled(!isScreenSharing);
      refreshTracks(room);
    } catch {
      // User cancelled browser screen share prompt or permission denied
    }
  }, [livekitEnabled, connectionState, isScreenSharing, refreshTracks]);

  const applyVideoEffect = useCallback(
    async (config: VideoEffectConfig): Promise<boolean> => {
      setVideoEffect(config);
      if (!livekitEnabled) return true;
      const room = roomRef.current;
      if (!room || connectionState !== ConnectionState.Connected) {
        return false;
      }
      const camPub = room.localParticipant.getTrackPublication(Track.Source.Camera);
      const camTrack = camPub?.track;
      if (!(camTrack instanceof LocalVideoTrack)) {
        return true;
      }
      try {
        if (config.mode === "none") {
          await camTrack.stopProcessor();
          return true;
        }
        if (!isVideoEffectsSupported()) {
          const msg = "Video background effects are not supported in this browser.";
          setMediaError(msg);
          onMediaErrorRef.current?.(msg);
          setVideoEffect({ mode: "none" });
          return false;
        }
        const processor = createCanvasVideoProcessor(config);
        await camTrack.setProcessor(processor);
        return true;
      } catch {
        const msg = "Unable to apply video background effect.";
        setMediaError(msg);
        onMediaErrorRef.current?.(msg);
        return false;
      }
    },
    [livekitEnabled, connectionState]
  );

  const publishRoomData = useCallback(
    async (payload: unknown): Promise<boolean> => {
      const room = roomRef.current;
      if (!room || connectionState !== ConnectionState.Connected) {
        return false;
      }
      try {
        const encoded = new TextEncoder().encode(JSON.stringify(payload));
        await room.localParticipant.publishData(encoded, { reliable: true });
        return true;
      } catch {
        return false;
      }
    },
    [connectionState]
  );

  const startAudio = useCallback(async () => {
    const room = roomRef.current;
    if (room) {
      await room.startAudio();
    }
  }, []);

  const disconnectRoom = useCallback(async () => {
    const room = roomRef.current;
    if (room) {
      roomRef.current = null;
      await room.disconnect();
    }
  }, []);

  return useMemo(
    () => ({
      connectionState,
      isMediaReady,
      mediaError,
      activeSpeakerIds,
      videoTracksByIdentity,
      audioTracksByIdentity,
      screenShare,
      isScreenSharing,
      audioDevices,
      speakerDevices,
      videoDevices,
      selectedAudioDeviceId,
      selectedSpeakerDeviceId,
      selectedVideoDeviceId,
      videoEffect,
      setMicEnabled,
      setCameraEnabled,
      switchAudioDevice,
      switchSpeakerDevice,
      switchVideoDevice,
      applyVideoEffect,
      publishRoomData,
      toggleScreenShare,
      startAudio,
      disconnectRoom,
    }),
    [
      connectionState,
      isMediaReady,
      mediaError,
      activeSpeakerIds,
      videoTracksByIdentity,
      audioTracksByIdentity,
      screenShare,
      isScreenSharing,
      audioDevices,
      speakerDevices,
      videoDevices,
      selectedAudioDeviceId,
      selectedSpeakerDeviceId,
      selectedVideoDeviceId,
      videoEffect,
      setMicEnabled,
      setCameraEnabled,
      switchAudioDevice,
      switchSpeakerDevice,
      switchVideoDevice,
      applyVideoEffect,
      publishRoomData,
      toggleScreenShare,
      startAudio,
      disconnectRoom,
    ]
  );
}
