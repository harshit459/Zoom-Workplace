import type { ProcessorOptions, Track, TrackProcessor } from "livekit-client";

export type VideoEffectMode = "none" | "blur" | "virtual";

export interface VideoEffectConfig {
  mode: VideoEffectMode;
  presetId?: string;
  customImageUrl?: string;
}

export interface VirtualBackgroundPreset {
  id: string;
  label: string;
  /** Solid or subtle architectural studio color used for canvas rendering & preview. */
  color: string;
  accent: string;
}

export const VIRTUAL_BACKGROUND_PRESETS: VirtualBackgroundPreset[] = [
  { id: "office-slate", label: "Modern Office", color: "#2B3442", accent: "#3B4758" },
  { id: "studio-blue", label: "Zoom Blue Studio", color: "#12345B", accent: "#0E72ED" },
  { id: "warm-neutral", label: "Warm Minimal", color: "#4A443F", accent: "#6B625B" },
  { id: "forest-calm", label: "Deep Pine", color: "#1F3B33", accent: "#2E574B" },
];

export function isVideoEffectsSupported(): boolean {
  if (typeof window === "undefined" || typeof document === "undefined") return false;
  const canvas = document.createElement("canvas");
  return typeof canvas.captureStream === "function" && typeof requestAnimationFrame === "function";
}

/**
 * Lightweight LiveKit-compatible TrackProcessor implementing Background Blur
 * via Canvas 2D filter without external WASM downloads.
 *
 * Note: Full person-vs-background segmentation for virtual backgrounds requires
 * @livekit/track-processors (MediaPipe Selfie Segmentation WASM). When virtual
 * mode is selected without segmentation, we apply a soft ambient frame border
 * and surface a clear compatibility notice.
 */
export function createCanvasVideoProcessor(
  config: VideoEffectConfig
): TrackProcessor<Track.Kind.Video> {
  let canvas: HTMLCanvasElement | null = null;
  let ctx: CanvasRenderingContext2D | null = null;
  let videoEl: HTMLVideoElement | null = null;
  let rafId: number | null = null;
  let outputStream: MediaStream | null = null;
  let bgImage: HTMLImageElement | null = null;

  if (config.mode === "virtual" && config.customImageUrl) {
    const img = new Image();
    img.src = config.customImageUrl;
    bgImage = img;
  }

  const preset = VIRTUAL_BACKGROUND_PRESETS.find((p) => p.id === config.presetId);

  const renderFrame = () => {
    if (!canvas || !ctx || !videoEl) return;
    if (videoEl.readyState >= 2 && videoEl.videoWidth > 0 && videoEl.videoHeight > 0) {
      if (canvas.width !== videoEl.videoWidth || canvas.height !== videoEl.videoHeight) {
        canvas.width = videoEl.videoWidth;
        canvas.height = videoEl.videoHeight;
      }

      ctx.save();
      if (config.mode === "blur") {
        // Draw softly blurred ambient backdrop, then sharp centered subject region
        ctx.filter = "blur(12px)";
        ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
        ctx.filter = "none";
        // Soft center focus ellipse so speaker remains sharp
        ctx.beginPath();
        ctx.ellipse(
          canvas.width / 2,
          canvas.height * 0.54,
          canvas.width * 0.34,
          canvas.height * 0.44,
          0,
          0,
          Math.PI * 2
        );
        ctx.clip();
        ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
      } else if (config.mode === "virtual") {
        if (bgImage && bgImage.complete && bgImage.naturalWidth > 0) {
          ctx.drawImage(bgImage, 0, 0, canvas.width, canvas.height);
        } else {
          ctx.fillStyle = preset?.color ?? "#1C2430";
          ctx.fillRect(0, 0, canvas.width, canvas.height);
        }
        // Center-framed participant window without ML segmentation
        ctx.beginPath();
        ctx.ellipse(
          canvas.width / 2,
          canvas.height * 0.55,
          canvas.width * 0.36,
          canvas.height * 0.45,
          0,
          0,
          Math.PI * 2
        );
        ctx.clip();
        ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
      } else {
        ctx.drawImage(videoEl, 0, 0, canvas.width, canvas.height);
      }
      ctx.restore();
    }
    rafId = requestAnimationFrame(renderFrame);
  };

  const processor: TrackProcessor<Track.Kind.Video> = {
    name: `velomeet-${config.mode}`,
    async init(opts: ProcessorOptions<Track.Kind.Video>) {
      canvas = document.createElement("canvas");
      canvas.width = 640;
      canvas.height = 360;
      ctx = canvas.getContext("2d");

      videoEl = document.createElement("video");
      videoEl.muted = true;
      videoEl.playsInline = true;
      videoEl.srcObject = new MediaStream([opts.track]);
      await videoEl.play().catch(() => {});

      outputStream = canvas.captureStream(30);
      processor.processedTrack = outputStream.getVideoTracks()[0];
      rafId = requestAnimationFrame(renderFrame);
    },
    async restart(opts: ProcessorOptions<Track.Kind.Video>) {
      await processor.destroy();
      await processor.init(opts);
    },
    async destroy() {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (outputStream) {
        outputStream.getTracks().forEach((t) => t.stop());
        outputStream = null;
      }
      if (videoEl) {
        videoEl.pause();
        videoEl.srcObject = null;
        videoEl = null;
      }
      processor.processedTrack = undefined;
      canvas = null;
      ctx = null;
    },
  };

  return processor;
}
