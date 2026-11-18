import type { CSSProperties, ReactNode } from "react";

/**
 * Decorative "stickers": small tilted badges with a white rim and a soft shadow, floating
 * slowly. Purely decorative (aria-hidden). Kept simple and flat so the look stays friendly
 * without being childish.
 */
export type StickerKind = "bulb" | "pencil" | "equation" | "star" | "chat" | "check" | "target";

const FILL: Record<StickerKind, string> = {
  bulb: "#fde68a",
  pencil: "#99f6e4",
  equation: "#ffffff",
  star: "#fcd34d",
  chat: "#ccfbf1",
  check: "#bbf7d0",
  target: "#fed7aa",
};

const INK = "#12302b";

function Art({ kind }: { kind: StickerKind }): ReactNode {
  const s = { stroke: INK, strokeWidth: 2.2, strokeLinecap: "round", strokeLinejoin: "round", fill: "none" } as const;
  switch (kind) {
    case "bulb":
      return (
        <>
          <path {...s} d="M24 12a9 9 0 0 0-5 16.5V32h10v-3.5A9 9 0 0 0 24 12z" fill="#fff7cc" />
          <path {...s} d="M20.5 36h7M22 39.5h4" />
          <path {...s} d="M24 6v2M35 11l-1.5 1.5M13 11l1.5 1.5M39 21h-2M11 21H9" />
        </>
      );
    case "pencil":
      return (
        <>
          <path {...s} d="M14 34l2-7 16-16 5 5-16 16-7 2z" fill="#fef9c3" />
          <path {...s} d="M29 14l5 5M16 27l5 5" />
        </>
      );
    case "equation":
      return (
        <text x="24" y="30" textAnchor="middle" fontSize="15" fontWeight="700" fill={INK} fontFamily="ui-serif, Georgia, serif" fontStyle="italic">
          x+y
        </text>
      );
    case "star":
      return (
        <path {...s} d="M24 10l4.2 8.6 9.5 1.4-6.9 6.7 1.6 9.4L24 31.6l-8.4 4.5 1.6-9.4-6.9-6.7 9.5-1.4z" fill="#fff7cc" />
      );
    case "chat":
      return (
        <>
          <path {...s} d="M12 15h24v15H22l-6 5v-5h-4z" fill="#ffffff" />
          <path {...s} d="M18 21h12M18 25h8" />
        </>
      );
    case "check":
      return <path {...s} strokeWidth={3} d="M15 25l6 6 12-13" />;
    case "target":
      return (
        <>
          <circle {...s} cx="24" cy="24" r="11" fill="#ffffff" />
          <circle {...s} cx="24" cy="24" r="5.5" />
          <circle cx="24" cy="24" r="1.8" fill={INK} />
        </>
      );
  }
}

export function Sticker({
  kind,
  size = 56,
  tilt = 0,
  delay = 0,
  float = true,
  className = "",
}: {
  kind: StickerKind;
  size?: number;
  tilt?: number;
  delay?: number;
  float?: boolean;
  className?: string;
}) {
  const style = { "--tilt": `${tilt}deg`, "--delay": `${delay}ms`, width: size, height: size } as CSSProperties;
  return (
    <span aria-hidden className={`${float ? "sticker" : ""} inline-block shrink-0 ${className}`} style={float ? style : { ...style, transform: `rotate(${tilt}deg)` }}>
      <svg viewBox="0 0 48 48" width={size} height={size} className="drop-shadow-[0_4px_6px_rgba(18,48,43,0.18)]">
        <rect x="2" y="2" width="44" height="44" rx="14" fill="#ffffff" />
        <rect x="5" y="5" width="38" height="38" rx="11" fill={FILL[kind]} />
        <Art kind={kind} />
      </svg>
    </span>
  );
}
