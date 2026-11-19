"use client";

/**
 * Visual renderer registry for the whiteboard. Each entry turns one structured action type
 * into a validated spec and renders it. To add a new visual (e.g. number lines, vectors,
 * animated constructions), add an entry here — the board model and board UI don't change.
 *
 * IMPORTANT: these action types are a PROPOSED extension of the shared whiteboard contract
 * (docs/proposals/whiteboard-visual-actions.md). The backend does not send them until the team
 * approves the contract change; until then they come only from the student's Graph view and
 * tests. Everything is plain data — nothing here evaluates model-generated code.
 */
import type { ReactNode } from "react";

import { tryCompile } from "./expression";
import { GeometryView, type GeometrySpec } from "./geometry";
import type { PlotPoint, Range } from "./graph";
import { PlotCard, type ParameterSpec } from "./plot-card";

export type PlotFunctionSpec = {
  type: "plot_function";
  title: string;
  functions: { expression: string; label?: string }[];
  x_range: Range;
  y_range: Range;
  parameters: ParameterSpec[];
  points: PlotPoint[];
  animate: string | null;
};
export type DrawGeometrySpec = { type: "draw_geometry"; title: string } & GeometrySpec;
export type VisualSpec = PlotFunctionSpec | DrawGeometrySpec;

type Entry<S extends VisualSpec> = {
  parse: (raw: Record<string, unknown>) => S | null;
  render: (spec: S) => ReactNode;
};

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const str = (v: unknown, max = 120): v is string => typeof v === "string" && v.trim() !== "" && v.length <= max;
const arr = (v: unknown, max = 50): unknown[] => (Array.isArray(v) ? v.slice(0, max) : []);
const obj = (v: unknown): Record<string, unknown> | null => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

function range(v: unknown, fallback: Range): Range {
  const r = Array.isArray(v) ? v : null;
  if (r && r.length === 2 && num(r[0]) && num(r[1]) && r[0] < r[1] && r[1] - r[0] <= 1e4) return [r[0], r[1]];
  return fallback;
}

const plotFunction: Entry<PlotFunctionSpec> = {
  parse(raw) {
    const functions = arr(raw.functions, 3)
      .map(obj)
      .filter((f): f is Record<string, unknown> => !!f && str(f.expression, 200) && tryCompile(f.expression as string).ok)
      .map((f) => ({ expression: f.expression as string, label: str(f.label, 60) ? (f.label as string) : undefined }));
    if (functions.length === 0) return null;
    const parameters = arr(raw.parameters, 4)
      .map(obj)
      .filter((p): p is Record<string, unknown> => !!p && typeof p.name === "string" && /^[a-wz]$/.test(p.name) && p.name !== "e")
      .map((p) => {
        const min = num(p.min) ? p.min : -5;
        const max = num(p.max) && (p.max as number) > min ? (p.max as number) : min + 10;
        const value = num(p.value) ? Math.min(max, Math.max(min, p.value)) : (min + max) / 2;
        return { name: p.name as string, min, max, value };
      });
    const points = arr(raw.points, 20)
      .map(obj)
      .filter((p): p is Record<string, unknown> => !!p && num(p.x) && num(p.y))
      .map((p) => ({ x: p.x as number, y: p.y as number, label: str(p.label, 30) ? (p.label as string) : undefined }));
    const animate = obj(raw.animate);
    return {
      type: "plot_function",
      title: str(raw.title) ? (raw.title as string) : "Graph",
      functions,
      x_range: range(raw.x_range, [-10, 10]),
      y_range: range(raw.y_range, [-10, 10]),
      parameters,
      points,
      animate: animate && typeof animate.parameter === "string" ? animate.parameter : null,
    };
  },
  render: (spec) => (
    <PlotCard
      expressions={spec.functions}
      parameters={spec.parameters}
      xRange={spec.x_range}
      yRange={spec.y_range}
      points={spec.points}
      autoAnimate={spec.animate ?? undefined}
      title={spec.title}
    />
  ),
};

const drawGeometry: Entry<DrawGeometrySpec> = {
  parse(raw) {
    const inBox = (v: unknown) => num(v) && v >= -1 && v <= 11;
    const points = arr(raw.points, 26)
      .map(obj)
      .filter((p): p is Record<string, unknown> => !!p && str(p.id, 10) && inBox(p.x) && inBox(p.y))
      .map((p) => ({ id: p.id as string, x: p.x as number, y: p.y as number, label: str(p.label, 12) ? (p.label as string) : undefined }));
    if (points.length === 0) return null;
    const ids = new Set(points.map((p) => p.id));
    const has = (v: unknown) => typeof v === "string" && ids.has(v);
    return {
      type: "draw_geometry",
      title: str(raw.title) ? (raw.title as string) : "Diagram",
      points,
      segments: arr(raw.segments).map(obj).filter((s): s is Record<string, unknown> => !!s && has(s.from) && has(s.to))
        .map((s) => ({ from: s.from as string, to: s.to as string, label: str(s.label, 12) ? (s.label as string) : undefined })),
      polygons: arr(raw.polygons, 10).map(obj).filter((p): p is Record<string, unknown> => !!p && Array.isArray(p.points) && p.points.length >= 3 && p.points.every(has))
        .map((p) => ({ points: p.points as string[] })),
      circles: arr(raw.circles, 10).map(obj).filter((c): c is Record<string, unknown> => !!c && has(c.center) && num(c.radius) && (c.radius as number) > 0 && (c.radius as number) <= 10)
        .map((c) => ({ center: c.center as string, radius: c.radius as number })),
      right_angles: arr(raw.right_angles, 10).map(obj).filter((r): r is Record<string, unknown> => !!r && has(r.vertex) && has(r.a) && has(r.b))
        .map((r) => ({ vertex: r.vertex as string, a: r.a as string, b: r.b as string })),
    };
  },
  render: (spec) => <GeometryView spec={spec} title={spec.title} />,
};

const REGISTRY: { [K in VisualSpec["type"]]: Entry<Extract<VisualSpec, { type: K }>> } = {
  plot_function: plotFunction,
  draw_geometry: drawGeometry,
};

export function isVisualType(type: unknown): type is VisualSpec["type"] {
  return typeof type === "string" && Object.prototype.hasOwnProperty.call(REGISTRY, type);
}

/** Validate a raw action of a registered visual type; null if unknown or invalid. */
export function parseVisual(raw: unknown): VisualSpec | null {
  const o = obj(raw);
  if (!o || !isVisualType(o.type)) return null;
  return (REGISTRY[o.type] as Entry<VisualSpec>).parse(o);
}

export function VisualRenderer({ spec }: { spec: VisualSpec }) {
  return <>{(REGISTRY[spec.type] as Entry<VisualSpec>).render(spec)}</>;
}
