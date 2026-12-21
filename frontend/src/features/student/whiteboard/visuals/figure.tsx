"use client";

import { useState, type CSSProperties } from "react";

/**
 * Labelled figures (a cell, an organ, apparatus) drawn part by part like a marker on a board.
 *
 * The tutor builds a figure over several spoken beats: the first `draw_figure` action draws the
 * outline, later ones (`layer_of`) add parts to it (see board-model.ts). Each newly added part is
 * drawn in with a stroke animation and its label is written next to it with a leader line. The
 * newest label carries `data-board-active` so the tutor character can point at it.
 *
 * Coordinates are in a 10 x 7 box with y pointing up. Everything is plain data: no model output
 * is ever evaluated.
 */

export type FigurePart = {
  id: string;
  shape: "ellipse" | "blob" | "dots" | "rounded_rect";
  x: number;
  y: number;
  rx: number;
  ry: number;
  rotate: number;
  fill: "none" | "soft" | "pink" | "purple" | "orange" | "green" | "blue";
  detail: "none" | "cristae" | "nucleolus" | "chloroplast";
  label?: string;
  label_x?: number;
  label_y?: number;
};

export type FigureSpec = {
  title: string;
  parts: FigurePart[];
  /** Part whose label was added last (the one the tutor is talking about). */
  active: string | null;
};

const UNIT = 48;
const W = 10 * UNIT;
const H = 7 * UNIT;
const px = (x: number) => x * UNIT;
const py = (y: number) => H - y * UNIT;

const FILL: Record<FigurePart["fill"], string> = {
  none: "none",
  soft: "var(--fig-soft)",
  pink: "var(--fig-pink)",
  purple: "var(--fig-purple)",
  orange: "var(--fig-orange)",
  green: "var(--fig-green)",
  blue: "var(--fig-blue)",
};

/** Small deterministic pseudo-random numbers so a figure always looks the same. */
function seeded(text: string) {
  let h = 2166136261;
  for (const ch of text) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return ((h ^= h >>> 16) >>> 0) / 4294967296;
  };
}

/** A hand-drawn closed outline around an ellipse (smooth Catmull-Rom curve). */
function blobPath(p: FigurePart): string {
  const rand = seeded(p.id);
  const n = 10;
  const phase = rand() * Math.PI;
  const pts = Array.from({ length: n }, (_, i) => {
    const t = (i / n) * Math.PI * 2;
    const wobble = 1 + 0.045 * Math.sin(3 * t + phase) + 0.03 * Math.cos(5 * t + phase * 2);
    return [px(p.x) + Math.cos(t) * px(p.rx) * wobble, py(p.y) + Math.sin(t) * px(p.ry) * wobble];
  });
  let d = `M${pts[0][0].toFixed(1)},${pts[0][1].toFixed(1)}`;
  for (let i = 0; i < n; i++) {
    const [p0, p1, p2, p3] = [pts[(i - 1 + n) % n], pts[i], pts[(i + 1) % n], pts[(i + 2) % n]];
    const c1 = [p1[0] + (p2[0] - p0[0]) / 6, p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [p2[0] - (p3[0] - p1[0]) / 6, p2[1] - (p3[1] - p1[1]) / 6];
    d += ` C${c1[0].toFixed(1)},${c1[1].toFixed(1)} ${c2[0].toFixed(1)},${c2[1].toFixed(1)} ${p2[0].toFixed(1)},${p2[1].toFixed(1)}`;
  }
  return `${d} Z`;
}

/** Folded inner membrane of a mitochondrion, drawn along its long axis. */
function cristaePath(rx: number, ry: number): string {
  const folds = 5;
  const left = -rx * 0.78;
  const step = (rx * 1.56) / folds;
  let d = `M${left.toFixed(1)},0`;
  for (let i = 0; i < folds; i++) {
    const x = left + step * (i + 0.5);
    const dir = i % 2 === 0 ? -1 : 1;
    d += ` Q${x.toFixed(1)},${(dir * ry * 1.25).toFixed(1)} ${(left + step * (i + 1)).toFixed(1)},0`;
  }
  return d;
}

function Shape({ part }: { part: FigurePart }) {
  const cx = px(part.x);
  const cy = py(part.y);
  const rx = px(part.rx);
  const ry = px(part.ry);
  const transform = part.rotate ? `rotate(${-part.rotate} ${cx} ${cy})` : undefined;
  const fill = FILL[part.fill];

  if (part.shape === "dots") {
    const rand = seeded(part.id);
    const dots = Array.from({ length: 14 }, () => {
      const t = rand() * Math.PI * 2;
      const r = Math.sqrt(rand());
      return [cx + Math.cos(t) * rx * r, cy + Math.sin(t) * ry * r];
    });
    return (
      <g className="fig-dots" transform={transform}>
        {dots.map(([x, y], i) => (
          <circle key={i} cx={x} cy={y} r={2.2} style={{ "--d": i } as CSSProperties} />
        ))}
      </g>
    );
  }

  return (
    <g transform={transform}>
      {part.shape === "blob" ? (
        <path d={blobPath(part)} className="fig-line" pathLength={1} style={{ fill }} strokeWidth={3.2} />
      ) : part.shape === "rounded_rect" ? (
        <rect
          x={cx - rx}
          y={cy - ry}
          width={rx * 2}
          height={ry * 2}
          rx={Math.min(rx, ry) * 0.35}
          className="fig-line"
          pathLength={1}
          style={{ fill }}
          strokeWidth={3}
        />
      ) : (
        <ellipse cx={cx} cy={cy} rx={rx} ry={ry} className="fig-line" pathLength={1} style={{ fill }} strokeWidth={2.6} />
      )}
      {part.detail === "nucleolus" && (
        <ellipse cx={cx + rx * 0.18} cy={cy + ry * 0.12} rx={rx * 0.3} ry={ry * 0.28} className="fig-detail fig-nucleolus" />
      )}
      {part.detail === "cristae" && (
        <path d={cristaePath(rx, ry)} transform={`translate(${cx} ${cy})`} className="fig-line fig-detail" pathLength={1} fill="none" strokeWidth={1.8} />
      )}
      {part.detail === "chloroplast" && (
        <g className="fig-detail">
          {[-0.45, 0, 0.45].map((k) => (
            <rect key={k} x={cx + k * rx - 5} y={cy - ry * 0.35} width={10} height={ry * 0.7} rx={2} className="fig-grana" />
          ))}
        </g>
      )}
    </g>
  );
}

/** Where a leader line from the label meets the part's outline. */
function leader(part: FigurePart, lx: number, ly: number): [number, number, number, number] {
  const cx = px(part.x);
  const cy = py(part.y);
  const rx = px(part.rx);
  const ry = px(part.ry);
  const right = lx > cx + rx * 0.5;
  // Start of the line: beside the label text (labels are written left to right from lx).
  const sx = right ? lx - 6 : lx + 28;
  const sy = right ? ly - 6 : ly < cy ? ly + 7 : ly - 22;
  const angle = Math.atan2(sy - cy, sx - cx);
  const r = (rx * ry) / Math.hypot(ry * Math.cos(angle), rx * Math.sin(angle)) || rx;
  const inside = part.shape === "blob" ? 1 : 0.72; // land on a membrane, inside small organelles
  return [sx, sy, cx + Math.cos(angle) * r * inside, cy + Math.sin(angle) * r * inside];
}

/** Keep the origin fixed so earlier layers stay still as later layers extend the drawing. */
function figureHeight(parts: FigurePart[]): number {
  if (parts.length === 0) return H + 32;
  let bottom = 0;
  for (const part of parts) {
    const angle = part.rotate * Math.PI / 180;
    const radius = Math.abs(Math.sin(angle)) * px(part.rx) + Math.abs(Math.cos(angle)) * px(part.ry);
    const shapeBottom = py(part.y) + radius * (part.shape === "blob" ? 1.1 : 1);
    const labelBottom = part.label ? py(part.label_y ?? part.y) + 10 : 0;
    bottom = Math.max(bottom, shapeBottom, labelBottom);
  }
  return Math.ceil(bottom) + 32;
}

/** Parts the student can choose (a diagram question). */
export type FigurePick = {
  parts: readonly string[];
  picked: string | null;
  disabled: boolean;
  onPick: (part: string) => void;
};

export function FigureView({
  spec,
  active = false,
  animate = true,
  pick,
}: {
  spec: FigureSpec;
  /** This figure holds the board's newest item: mark its active label for the tutor's hand. */
  active?: boolean;
  animate?: boolean;
  pick?: FigurePick;
}) {
  // Parts already drawn when the figure first renders (a restored board) are not redrawn.
  const [shown] = useState(() => new Set(animate ? [] : spec.parts.map((p) => p.id)));
  let order = 0;

  return (
    <figure className="board-ink fig" data-testid="figure">
      <svg
        viewBox={`-24 -16 ${W + 48} ${figureHeight(spec.parts)}`}
        role="img"
        aria-label={`${spec.title}: ${spec.parts.flatMap((p) => (p.label ? [p.label] : [])).join(", ")}`}
        className="mx-auto block h-auto w-full max-w-md overflow-visible"
      >
        {spec.parts.map((part) => {
          const fresh = !shown.has(part.id);
          const step = fresh ? order++ : 0;
          const lx = px(part.label_x ?? part.x + part.rx + 1.2);
          const ly = py(part.label_y ?? part.y);
          const isActive = active && spec.active === part.id;
          const [x1, y1, x2, y2] = part.label ? leader(part, lx, ly) : [0, 0, 0, 0];
          const pickable = pick?.parts.includes(part.id) ?? false;
          return (
            <g
              key={part.id}
              onClick={pickable && !pick?.disabled ? () => pick?.onPick(part.id) : undefined}
              className={`${fresh ? "fig-part fig-new" : "fig-part"} ${pickable ? "fig-pick" : ""} ${
                pickable && pick?.picked === part.id ? "fig-picked" : ""
              }`}
              style={{ "--step": step } as CSSProperties}
              data-part={part.id}
              data-board-active={isActive && !part.label ? "true" : undefined}
            >
              <Shape part={part} />
              {part.label && (
                <g className="fig-label">
                  <line x1={x1} y1={y1} x2={x2} y2={y2} className="fig-line fig-leader" pathLength={1} strokeWidth={1.6} />
                  <circle cx={x2} cy={y2} r={2.6} className="fig-pin" />
                  <text
                    x={lx}
                    y={ly}
                    className={`fig-text font-hand ${isActive ? "fig-text-active" : ""}`}
                    data-board-active={isActive ? "true" : undefined}
                  >
                    {part.label}
                  </text>
                </g>
              )}
            </g>
          );
        })}
      </svg>
    </figure>
  );
}
