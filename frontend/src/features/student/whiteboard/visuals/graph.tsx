"use client";

import { useId } from "react";

import type { CompiledExpression } from "./expression";

export type Range = readonly [number, number];
export type PlotFunction = { expr: CompiledExpression; color: string; label: string };
export type PlotPoint = { x: number; y: number; label?: string };

export const DEFAULT_RANGE: Range = [-10, 10];
export const CURVE_COLORS = ["#0f766e", "#e11d48", "#2563eb"] as const;

const W = 600;
const H = 400;
const SAMPLES = 480;

/**
 * Sample y = f(x) across the x-range into polyline segments in data coordinates. The line is
 * broken where f is undefined or jumps across the view (e.g. at the asymptote of 1/x).
 */
export function sampleCurve(
  f: (x: number) => number,
  xRange: Range,
  yRange: Range,
  samples = SAMPLES,
): [number, number][][] {
  const [x0, x1] = xRange;
  const span = yRange[1] - yRange[0];
  const lo = yRange[0] - span * 2;
  const hi = yRange[1] + span * 2;
  const segments: [number, number][][] = [];
  let current: [number, number][] = [];
  let prev: number | null = null;
  for (let i = 0; i <= samples; i++) {
    const x = x0 + ((x1 - x0) * i) / samples;
    const y = f(x);
    const usable = Number.isFinite(y);
    const jump = usable && prev !== null && Math.abs(y - prev) > span * 1.5 && (y > hi || y < lo || prev > hi || prev < lo);
    if (!usable || jump) {
      if (current.length > 1) segments.push(current);
      current = [];
      prev = usable ? y : null;
      if (!usable) continue;
    }
    current.push([x, Math.max(lo, Math.min(hi, y))]);
    prev = y;
  }
  if (current.length > 1) segments.push(current);
  return segments;
}

/** A tidy grid step (1, 2, 5 × 10^n) giving about 8–12 lines across the range. */
export function niceStep(span: number): number {
  const raw = span / 10;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const n = raw / mag;
  return (n < 1.5 ? 1 : n < 3.5 ? 2 : n < 7.5 ? 5 : 10) * mag;
}

function ticks([a, b]: Range): number[] {
  const step = niceStep(b - a);
  const out: number[] = [];
  for (let v = Math.ceil(a / step) * step; v <= b + 1e-9; v += step) out.push(Math.round(v / step) * step);
  return out;
}

const fmt = (v: number) => (Math.abs(v) < 1e-9 ? "0" : Number(v.toPrecision(4)).toString());

/** SVG plot of one or more functions (with current parameter values) and optional points. */
export function GraphView({
  functions,
  params = {},
  xRange = DEFAULT_RANGE,
  yRange = DEFAULT_RANGE,
  points = [],
  title,
  onPick,
}: {
  functions: readonly PlotFunction[];
  params?: Readonly<Record<string, number>>;
  xRange?: Range;
  yRange?: Range;
  points?: readonly PlotPoint[];
  title: string;
  /** Clicking the graph picks a point (graph coordinates). */
  onPick?: (x: number, y: number) => void;
}) {
  const sx = (x: number) => ((x - xRange[0]) / (xRange[1] - xRange[0])) * W;
  const sy = (y: number) => H - ((y - yRange[0]) / (yRange[1] - yRange[0])) * H;
  const clipId = useId();
  const toPath = (seg: [number, number][]) =>
    seg.map(([x, y], i) => `${i ? "L" : "M"}${sx(x).toFixed(1)} ${sy(y).toFixed(1)}`).join("");
  const xAxis = yRange[0] <= 0 && yRange[1] >= 0 ? sy(0) : null;
  const yAxis = xRange[0] <= 0 && xRange[1] >= 0 ? sx(0) : null;

  return (
    <figure className="overflow-hidden rounded-2xl border border-border bg-surface">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={title}
        className={`block h-auto w-full ${onPick ? "cursor-crosshair" : ""}`}
        data-testid="graph"
        onClick={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          if (!onPick || box.width === 0 || box.height === 0) return;
          const u = (event.clientX - box.left) / box.width;
          const v = (event.clientY - box.top) / box.height;
          onPick(xRange[0] + u * (xRange[1] - xRange[0]), yRange[1] - v * (yRange[1] - yRange[0]));
        }}
      >
        <defs>
          <clipPath id={clipId}>
            <rect width={W} height={H} />
          </clipPath>
        </defs>
        {ticks(xRange).map((v) => (
          <line key={`gx${v}`} x1={sx(v)} x2={sx(v)} y1={0} y2={H} stroke="currentColor" className="text-border" strokeWidth={1} />
        ))}
        {ticks(yRange).map((v) => (
          <line key={`gy${v}`} x1={0} x2={W} y1={sy(v)} y2={sy(v)} stroke="currentColor" className="text-border" strokeWidth={1} />
        ))}
        {xAxis !== null && <line x1={0} x2={W} y1={xAxis} y2={xAxis} stroke="currentColor" className="text-muted" strokeWidth={1.5} />}
        {yAxis !== null && <line x1={yAxis} x2={yAxis} y1={0} y2={H} stroke="currentColor" className="text-muted" strokeWidth={1.5} />}
        <g className="fill-current text-muted" fontSize={11}>
          {ticks(xRange).map((v) =>
            v === 0 ? null : (
              <text key={`tx${v}`} x={sx(v)} y={Math.min(H - 4, (xAxis ?? H - 16) + 14)} textAnchor="middle">
                {fmt(v)}
              </text>
            ),
          )}
          {ticks(yRange).map((v) =>
            v === 0 ? null : (
              <text key={`ty${v}`} x={Math.max(4, (yAxis ?? 16) - 6)} y={sy(v) + 4} textAnchor="end">
                {fmt(v)}
              </text>
            ),
          )}
        </g>
        <g clipPath={`url(#${clipId})`}>
          {functions.map((fn) =>
            sampleCurve((x) => fn.expr.evaluate(x, params), xRange, yRange).map((seg, i) => (
              <path
                key={`${fn.label}-${i}`}
                data-curve={fn.label}
                d={toPath(seg)}
                fill="none"
                stroke={fn.color}
                strokeWidth={2.5}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            )),
          )}
          {points.map((p, i) => (
            <g key={`p${i}`}>
              <circle cx={sx(p.x)} cy={sy(p.y)} r={4.5} className="fill-sun-400 stroke-brand-900" strokeWidth={1.5} />
              {p.label && (
                <text x={sx(p.x) + 8} y={sy(p.y) - 8} fontSize={12} className="fill-current text-foreground">
                  {p.label}
                </text>
              )}
            </g>
          ))}
        </g>
      </svg>
      {functions.length > 0 && (
        <figcaption className="flex flex-wrap gap-x-4 gap-y-1 border-t border-border px-3 py-2 text-xs">
          {functions.map((fn) => (
            <span key={fn.label} className="inline-flex items-center gap-1.5">
              <span className="h-0.5 w-4 rounded" style={{ backgroundColor: fn.color }} aria-hidden />
              <span className="font-mono">y = {fn.label}</span>
            </span>
          ))}
        </figcaption>
      )}
    </figure>
  );
}
