/**
 * Mapping between P04 whiteboard strokes and the P15 `Annotation` contract.
 *
 * `Annotation.data` is renderer-owned (docs/api-contracts.md). P05 stores strokes as:
 *
 *   {
 *     "format": "stroke-v1",          // version of this payload
 *     "tool": "pen" | "highlighter",
 *     "color": "#12302b",
 *     "width": 3,                      // in board units
 *     "board_width": 1000,             // coordinate space: x and y are in units of width/1000
 *     "points": [[x, y], ...]          // rounded to 0.1
 *   }
 *
 * `kind` is "freehand" for pen strokes and "highlight" for highlighter strokes; `target` is
 * "question" (drawn over the question) or "whiteboard" (the rough-working board).
 * Annotations this client doesn't understand (other formats or kinds, e.g. future text notes)
 * are kept untouched and sent back on every save, so no one else's data is lost.
 */
import type { Annotation } from "@/lib/api/types";

import { BOARD_WIDTH, type Point, type Stroke } from "../whiteboard/annotations";

export type Surface = Annotation["target"];
export const STROKE_FORMAT = "stroke-v1";

export type StrokeMeta = { annotationId: string; createdAt: string };

const round = (n: number) => Math.round(n * 10) / 10;

export function annotationIdFor(strokeId: string): string {
  const safe = strokeId.toLowerCase().replace(/[^a-z0-9_]/g, "_").replace(/^stroke_/, "");
  return `ann_${safe}`.slice(0, 80);
}

export function strokeToAnnotation(stroke: Stroke, target: Surface, meta: StrokeMeta): Annotation {
  return {
    annotation_id: meta.annotationId,
    target,
    kind: stroke.tool === "highlighter" ? "highlight" : "freehand",
    data: {
      format: STROKE_FORMAT,
      tool: stroke.tool,
      color: stroke.color,
      width: stroke.width,
      board_width: BOARD_WIDTH,
      points: stroke.points.map(([x, y]) => [round(x), round(y)]),
    },
    created_at: meta.createdAt,
  };
}

/** A stroke from a saved annotation, or null if it isn't one this client drew. */
export function annotationToStroke(a: Annotation): Stroke | null {
  const d = a.data as Record<string, unknown>;
  if (d?.format !== STROKE_FORMAT) return null;
  if (d.tool !== "pen" && d.tool !== "highlighter") return null;
  if (typeof d.color !== "string" || typeof d.width !== "number" || !Array.isArray(d.points)) return null;
  const scale = typeof d.board_width === "number" && d.board_width > 0 ? BOARD_WIDTH / d.board_width : 1;
  const points: Point[] = [];
  for (const p of d.points) {
    if (!Array.isArray(p) || p.length !== 2 || !p.every((n) => Number.isFinite(n))) return null;
    points.push([p[0] * scale, p[1] * scale]);
  }
  if (points.length === 0) return null;
  return { id: a.annotation_id, tool: d.tool, color: d.color, width: d.width * scale, points };
}

export type SplitAnnotations = {
  strokes: Record<Surface, Stroke[]>;
  meta: Map<string, StrokeMeta>;
  /** Saved annotations this client can't draw — preserved as-is. */
  others: Annotation[];
};

export function splitAnnotations(list: readonly Annotation[]): SplitAnnotations {
  const strokes: Record<Surface, Stroke[]> = { question: [], whiteboard: [] };
  const meta = new Map<string, StrokeMeta>();
  const others: Annotation[] = [];
  for (const a of list) {
    const stroke = annotationToStroke(a);
    if (stroke) {
      strokes[a.target].push(stroke);
      meta.set(stroke.id, { annotationId: a.annotation_id, createdAt: a.created_at });
    } else {
      others.push(a);
    }
  }
  return { strokes, meta, others };
}

/** The full list to PUT: every stroke on both surfaces plus preserved annotations. */
export function buildAnnotationList(
  strokes: Record<Surface, readonly Stroke[]>,
  meta: ReadonlyMap<string, StrokeMeta>,
  others: readonly Annotation[],
  now: () => string = () => new Date().toISOString(),
): Annotation[] {
  const list: Annotation[] = [...others];
  for (const target of ["question", "whiteboard"] as const) {
    for (const stroke of strokes[target]) {
      const m = meta.get(stroke.id) ?? { annotationId: annotationIdFor(stroke.id), createdAt: now() };
      list.push(strokeToAnnotation(stroke, target, m));
    }
  }
  return list;
}
