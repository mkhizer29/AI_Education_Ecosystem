import type { ReactNode } from "react";

/**
 * Brand "art tiles": the product's illustration language (a white-rimmed, rounded, slightly tilted
 * pastel tile with a flat ink drawing), shared by the home page, student and teacher areas.
 * Purely decorative (aria-hidden). Floating respects prefers-reduced-motion (globals.css).
 */
export type ArtKind =
  | "bulb"
  | "pencil"
  | "equation"
  | "star"
  | "chat"
  | "check"
  | "target"
  | "waveform"
  | "notebook"
  | "chart"
  | "checklist"
  | "board"
  | "spark"
  | "book"
  | "cap";

const INK = "currentColor";

function Art({ kind }: { kind: ArtKind }): ReactNode {
  const s = { stroke: INK, strokeWidth: 2.2, strokeLinecap: "round", strokeLinejoin: "round", fill: "none" } as const;
  switch (kind) {
    case "bulb":
      return (
        <>
          <path {...s} d="M24 12a9 9 0 0 0-5 16.5V32h10v-3.5A9 9 0 0 0 24 12z" fill="#fff6d6" />
          <path {...s} d="M20.5 36h7M22 39.5h4" />
          <path {...s} d="M24 6v2M35 11l-1.5 1.5M13 11l1.5 1.5M39 21h-2M11 21H9" />
        </>
      );
    case "pencil":
      return (
        <>
          <path {...s} d="M14 34l2-7 16-16 5 5-16 16-7 2z" fill="#fff6d6" />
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
      return <path {...s} d="M24 10l4.2 8.6 9.5 1.4-6.9 6.7 1.6 9.4L24 31.6l-8.4 4.5 1.6-9.4-6.9-6.7 9.5-1.4z" fill="#fff6d6" />;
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
    case "waveform":
      return <path {...s} strokeWidth={2.6} d="M12 24v0M16.5 20v8M21 15v18M25.5 18v12M30 13v22M34.5 19v10M38 23v2" />;
    case "notebook":
      return (
        <>
          <rect {...s} x="14" y="11" width="21" height="26" rx="3" fill="#ffffff" />
          <path {...s} d="M19 11v26M23 18h8M23 23h8M23 28h5" />
        </>
      );
    case "chart":
      return (
        <>
          <path {...s} d="M12 36h25" />
          <rect {...s} x="15" y="25" width="5" height="11" rx="1.5" fill="#ffffff" />
          <rect {...s} x="22" y="19" width="5" height="17" rx="1.5" fill="#ffcb4d" />
          <rect {...s} x="29" y="13" width="5" height="23" rx="1.5" fill="#ffffff" />
        </>
      );
    case "checklist":
      return (
        <>
          <path {...s} d="M13 16l2.5 2.5L20 14M13 25l2.5 2.5L20 23M13 34l2.5 2.5L20 32" />
          <path {...s} d="M24 17h11M24 26h11M24 35h7" />
        </>
      );
    case "board":
      return (
        <>
          <rect {...s} x="10" y="12" width="28" height="19" rx="2.5" fill="#15112e" />
          <path d="M15 21h8M15 25.5h12" stroke="#ffcb4d" strokeWidth={2.2} strokeLinecap="round" />
          <path {...s} d="M20 31l-3 6M28 31l3 6" />
        </>
      );
    case "spark":
      return (
        <>
          <path {...s} d="M22 10l2.6 8.4L33 21l-8.4 2.6L22 32l-2.6-8.4L11 21l8.4-2.6z" fill="#ffffff" />
          <path {...s} d="M34 29l1.2 3.8L39 34l-3.8 1.2L34 39l-1.2-3.8L29 34l3.8-1.2z" fill="#ffffff" />
        </>
      );
    case "book":
      return (
        <>
          <path {...s} d="M24 15c-3-2.5-7-3-11-2.5v20c4-.5 8 0 11 2.5 3-2.5 7-3 11-2.5v-20c-4-.5-8 0-11 2.5z" fill="#ffffff" />
          <path {...s} d="M24 15v20" />
        </>
      );
    case "cap":
      return (
        <>
          <path {...s} d="M9 20l15-7 15 7-15 7z" fill="#ffffff" />
          <path {...s} d="M16 24v7c0 2 3.6 4 8 4s8-2 8-4v-7M37 21v8" />
        </>
      );
  }
}

export function ArtTile({
  kind,
  size = 56,
  tilt = 0,
  delay = 0,
  float = true,
  className = "",
}: {
  kind: ArtKind;
  size?: number;
  tilt?: number;
  delay?: number;
  float?: boolean;
  className?: string;
}) {
  void tilt;
  void delay;
  void float;
  return (
    <span
      aria-hidden
      className={`art-tile inline-grid shrink-0 place-items-center rounded-lg border border-[color-mix(in_oklab,currentColor_18%,transparent)] text-[var(--accent,#1f4e79)] ${className}`}
      style={{ width: size, height: size }}
    >
      <svg viewBox="4 4 40 40" width={Math.round(size * 0.72)} height={Math.round(size * 0.72)}>
        <Art kind={kind} />
      </svg>
    </span>
  );
}
