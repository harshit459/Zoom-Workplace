"use client";

import { useEffect, useRef, useState } from "react";
import type { Track } from "livekit-client";
import { Volume2 } from "lucide-react";

interface RemoteAudioTrackItemProps {
  track: Track;
  onAutoplayBlocked: () => void;
  onRegister: (el: HTMLAudioElement) => void;
  onUnregister: (el: HTMLAudioElement) => void;
}

function RemoteAudioTrackItem({
  track,
  onAutoplayBlocked,
  onRegister,
  onUnregister,
}: RemoteAudioTrackItemProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const onBlockedRef = useRef(onAutoplayBlocked);
  const onRegisterRef = useRef(onRegister);
  const onUnregisterRef = useRef(onUnregister);
  onBlockedRef.current = onAutoplayBlocked;
  onRegisterRef.current = onRegister;
  onUnregisterRef.current = onUnregister;

  useEffect(() => {
    const el = audioRef.current;
    if (!el) return;
    let active = true;
    onRegisterRef.current(el);
    track.attach(el);

    const playPromise = el.play();
    if (playPromise && typeof playPromise.catch === "function") {
      playPromise.catch(() => {
        if (active && el.isConnected) {
          onBlockedRef.current();
        }
      });
    }

    return () => {
      active = false;
      onUnregisterRef.current(el);
      track.detach(el);
    };
  }, [track]);

  return <audio ref={audioRef} autoPlay playsInline />;
}

interface RemoteAudioRendererProps {
  audioTracksByIdentity: Map<string, Track>;
  onStartAudio?: () => Promise<void>;
}

export function RemoteAudioRenderer({
  audioTracksByIdentity,
  onStartAudio,
}: RemoteAudioRendererProps) {
  const [autoplayBlocked, setAutoplayBlocked] = useState(false);
  const elementsRef = useRef<Set<HTMLAudioElement>>(new Set());

  const handleEnableAudio = async () => {
    try {
      await onStartAudio?.();
      const activeElements = Array.from(elementsRef.current).filter(
        (el) => el.isConnected
      );
      if (activeElements.length === 0) {
        setAutoplayBlocked(false);
        return;
      }

      const results = await Promise.allSettled(
        activeElements.map((el) => Promise.resolve(el.play()))
      );

      const anyStillBlocked = activeElements.some(
        (el, idx) => el.isConnected && results[idx]?.status === "rejected"
      );
      setAutoplayBlocked(anyStillBlocked);
    } catch {
      setAutoplayBlocked(true);
    }
  };

  const entries = Array.from(audioTracksByIdentity.entries());

  return (
    <>
      <div className="sr-only" aria-hidden="true">
        {entries.map(([identity, track]) => (
          <RemoteAudioTrackItem
            key={identity}
            track={track}
            onAutoplayBlocked={() => setAutoplayBlocked(true)}
            onRegister={(el) => {
              elementsRef.current.add(el);
            }}
            onUnregister={(el) => {
              elementsRef.current.delete(el);
            }}
          />
        ))}
      </div>

      {autoplayBlocked && entries.length > 0 && (
        <div className="fixed left-1/2 top-14 z-50 -translate-x-1/2">
          <button
            type="button"
            onClick={handleEnableAudio}
            className="inline-flex items-center gap-2 rounded-[10px] border border-[#2D8CFF] bg-[#0E72ED] px-4 py-2 text-[13px] font-semibold text-white shadow-lg transition-colors hover:bg-[#0B5ED7] cursor-pointer"
          >
            <Volume2 className="h-4 w-4" />
            Enable Audio
          </button>
        </div>
      )}
    </>
  );
}
