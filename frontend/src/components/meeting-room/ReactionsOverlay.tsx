"use client";

export interface ReactionPreset {
  id: string;
  label: string;
  emoji: string;
}

export const REACTION_PRESETS: ReactionPreset[] = [
  { id: "applause", label: "Applause", emoji: "👏" },
  { id: "like", label: "Like", emoji: "👍" },
  { id: "laugh", label: "Laugh", emoji: "😂" },
  { id: "surprised", label: "Surprised", emoji: "😮" },
  { id: "love", label: "Love", emoji: "❤️" },
  { id: "celebrate", label: "Celebrate", emoji: "🎉" },
];

export interface FloatingReaction {
  id: string;
  senderName: string;
  emoji: string;
  lane?: number;
}

// Horizontal lanes kept inside the left vertical strip without clipping on mobile viewports
const LANE_LEFT_CLASSES = [
  "left-[8px] sm:left-[6%]",
  "left-[20px] sm:left-[20%]",
  "left-[32px] sm:left-[34%]",
  "left-[44px] sm:left-[48%]",
  "left-[56px] sm:left-[62%]",
];

export function ReactionsOverlay({ reactions }: { reactions: FloatingReaction[] }) {
  if (reactions.length === 0) return null;

  return (
    <div
      aria-live="polite"
      className="pointer-events-none absolute inset-y-0 left-0 z-30 w-[40%] min-w-[160px] max-w-[320px] overflow-visible sm:w-[26%] sm:overflow-hidden"
    >
      {reactions.map((r, idx) => {
        const laneIndex = (r.lane ?? idx) % LANE_LEFT_CLASSES.length;
        const driftMid = laneIndex % 2 === 0 ? "-6px" : "6px";
        const driftEnd = laneIndex % 2 === 0 ? "8px" : "-8px";
        return (
          <div
            key={r.id}
            style={
              {
                "--drift-x-mid": driftMid,
                "--drift-x-end": driftEnd,
              } as React.CSSProperties
            }
            className={`animate-zoom-float absolute bottom-6 ${LANE_LEFT_CLASSES[laneIndex]} flex flex-col items-center gap-1`}
          >
            <span className="text-[36px] leading-none drop-shadow-[0_4px_12px_rgba(0,0,0,0.45)]">
              {r.emoji}
            </span>
            <span className="max-w-[110px] truncate rounded-full border border-[#2D3138] bg-[#1C1F24]/90 px-2 py-0.5 text-[11px] font-medium text-[#E5E7EB] shadow-md">
              {r.senderName}
            </span>
          </div>
        );
      })}
    </div>
  );
}
