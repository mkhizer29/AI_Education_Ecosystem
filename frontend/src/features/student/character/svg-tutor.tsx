"use client";

import type { CSSProperties } from "react";

import type { CharacterState } from "./character-state";

/**
 * The tutor character: an original 2D design drawn in SVG (no images, no external assets).
 *
 * Purely presentational: it renders a `CharacterState` and nothing else. Animations live in
 * student.css under `.tutor-svg[data-state=...]` and are switched off for reduced motion.
 * `talking` animates the mouth while a line is spoken or read; this is an approximate speaking
 * animation, not lip-sync to the audio.
 */

export type Palette = {
  skin: string;
  hair: string;
  top: string;
  collar: string;
  accent: string;
  glasses?: boolean;
  bun?: boolean;
};

export const PALETTES: Record<string, Palette> = {
  nova: { skin: "#f2c9a5", hair: "#3b2a4f", top: "#7c5cf8", collar: "#ffffff", accent: "#ffcb4d" },
  sage: { skin: "#c98e68", hair: "#1f1a17", top: "#2f9e8f", collar: "#eaf7f4", accent: "#ff8a65", glasses: true },
  pip: { skin: "#ffdcc0", hair: "#d9692b", top: "#ec5a96", collar: "#fff4f8", accent: "#5bc0eb", bun: true },
};

export function SvgTutor({
  state,
  talking,
  palette = "nova",
  size = 160,
  title,
  aim = null,
}: {
  state: CharacterState;
  talking: boolean;
  palette?: keyof typeof PALETTES | string;
  size?: number;
  title?: string;
  /**
   * Angle of the marker arm towards what the tutor is writing or pointing at, in degrees
   * (0 = hanging down, 90 = straight out towards the board, 180 = straight up). Null keeps the
   * default poses.
   */
  aim?: number | null;
}) {
  const p = PALETTES[palette] ?? PALETTES.nova;
  const vars = {
    "--t-skin": p.skin,
    "--t-hair": p.hair,
    "--t-top": p.top,
    "--t-collar": p.collar,
    "--t-accent": p.accent,
    ...(aim === null ? {} : { "--aim": `${aim.toFixed(1)}deg` }),
  } as CSSProperties;
  const mouthOpen = talking && ["speaking", "writing", "pointing", "encouraging", "happy"].includes(state);

  return (
    <svg
      viewBox="0 0 160 200"
      width={size}
      height={(size * 200) / 160}
      className="tutor-svg"
      data-state={state}
      data-talking={mouthOpen ? "true" : "false"}
      data-aiming={aim === null ? undefined : "true"}
      style={vars}
      role="img"
      aria-label={title ?? "Your tutor"}
    >
      <ellipse cx="80" cy="192" rx="44" ry="6" className="t-shadow" />

      <g className="t-figure">
        {/* Body */}
        <g className="t-body">
          <path d="M38 196 C38 150 52 132 80 132 C108 132 122 150 122 196 Z" fill="var(--t-top)" />
          <path d="M66 133 L80 152 L94 133 Z" fill="var(--t-collar)" />
          <rect x="74" y="122" width="12" height="14" rx="5" fill="var(--t-skin)" />
        </g>

        {/* Back arm (viewer's right): thinking, encouraging (thumbs up) */}
        <g className="t-arm t-arm-back">
          <rect x="112" y="138" width="13" height="44" rx="6.5" fill="var(--t-top)" />
          <circle cx="118.5" cy="183" r="7.5" fill="var(--t-skin)" />
          <rect className="t-thumb" x="114.5" y="171" width="5" height="9" rx="2.5" fill="var(--t-skin)" />
        </g>

        {/* Head */}
        <g className="t-head">
          {p.bun && <circle cx="80" cy="26" r="12" fill="var(--t-hair)" />}
          <circle cx="41" cy="76" r="7" fill="var(--t-skin)" />
          <circle cx="119" cy="76" r="7" fill="var(--t-skin)" />
          <ellipse cx="80" cy="72" rx="39" ry="42" fill="var(--t-skin)" />
          <path
            d="M41 66 C40 38 58 28 80 28 C104 28 121 40 119 66 C110 52 98 46 84 47 C88 52 86 56 82 56 C72 50 56 52 41 66 Z"
            fill="var(--t-hair)"
          />
          <circle cx="60" cy="88" r="6" className="t-cheek" />
          <circle cx="100" cy="88" r="6" className="t-cheek" />

          {/* Eyes: open (default) and happy arcs */}
          <g className="t-eyes">
            <g className="t-eye">
              <ellipse cx="65" cy="74" rx="6" ry="7" fill="#fff" />
              <circle className="t-pupil" cx="65" cy="75" r="3.6" fill="#231c2e" />
            </g>
            <g className="t-eye">
              <ellipse cx="95" cy="74" rx="6" ry="7" fill="#fff" />
              <circle className="t-pupil" cx="95" cy="75" r="3.6" fill="#231c2e" />
            </g>
          </g>
          <g className="t-eyes-happy" fill="none" stroke="#231c2e" strokeWidth="3" strokeLinecap="round">
            <path d="M59 76 Q65 68 71 76" />
            <path d="M89 76 Q95 68 101 76" />
          </g>
          {p.glasses && (
            <g className="t-glasses" fill="none" stroke="#231c2e" strokeWidth="2">
              <circle cx="65" cy="74" r="10" />
              <circle cx="95" cy="74" r="10" />
              <path d="M75 74 L85 74" />
            </g>
          )}

          {/* Brows */}
          <path className="t-brow t-brow-l" d="M57 61 Q65 57 72 60" stroke="var(--t-hair)" strokeWidth="3" fill="none" strokeLinecap="round" />
          <path className="t-brow t-brow-r" d="M88 60 Q95 57 103 61" stroke="var(--t-hair)" strokeWidth="3" fill="none" strokeLinecap="round" />

          {/* Mouths: one is shown per state (see CSS) */}
          <path className="t-mouth t-mouth-smile" d="M70 95 Q80 103 90 95" stroke="#7a2e3a" strokeWidth="3" fill="none" strokeLinecap="round" />
          <path className="t-mouth t-mouth-grin" d="M67 93 Q80 110 93 93 Z" fill="#7a2e3a" />
          <ellipse className="t-mouth t-mouth-talk" cx="80" cy="97" rx="7" ry="5" fill="#7a2e3a" />
          <ellipse className="t-mouth t-mouth-o" cx="82" cy="98" rx="3.5" ry="4" fill="#7a2e3a" />
        </g>

        {/* Front arm (viewer's left), holding a marker: writes and points at the board */}
        <g className="t-arm t-arm-front">
          <rect x="35" y="138" width="13" height="44" rx="6.5" fill="var(--t-top)" />
          <circle cx="41.5" cy="183" r="7.5" fill="var(--t-skin)" />
          <rect className="t-marker" x="38" y="184" width="7" height="14" rx="2" fill="var(--t-accent)" />
        </g>
      </g>

      {/* State props */}
      <g className="t-prop t-think" fill="#ffffff" stroke="#c9c2e0" strokeWidth="1.5">
        <circle cx="128" cy="40" r="4" />
        <circle cx="138" cy="28" r="6" />
        <ellipse cx="148" cy="12" rx="11" ry="8" />
      </g>
      <text className="t-prop t-question" x="126" y="38" fontSize="30" fontWeight="700" fill="var(--t-accent)">?</text>
      <g className="t-prop t-sparkles" fill="var(--t-accent)">
        <path d="M24 40 l3 7 7 3 -7 3 -3 7 -3 -7 -7 -3 7 -3 z" />
        <path d="M134 22 l2 5 5 2 -5 2 -2 5 -2 -5 -5 -2 5 -2 z" />
        <path d="M142 70 l2 4 4 2 -4 2 -2 4 -2 -4 -4 -2 4 -2 z" />
      </g>
      <g className="t-prop t-listen" fill="none" stroke="var(--t-accent)" strokeWidth="2.5" strokeLinecap="round">
        <path d="M128 68 Q134 76 128 84" />
        <path d="M134 62 Q144 76 134 90" />
      </g>
    </svg>
  );
}
