/**
 * Annotation layer on paper pages (E02, FYP-29): a pure model, no React.
 *
 * Coordinates are page units: the page is always 1000 units wide and y uses the same units
 * (`PAGE_UNITS`), so marks stay on the same spot of the page at any zoom or scroll position.
 * Each page keeps its own marks and its own undo/redo history. History entries are snapshots of
 * the page's marks before and after an action, so undo and redo are exact.
 */
import type { PaperMark } from "@/lib/api/types";

import { hitsStroke, strokePath, type Point } from "../whiteboard/annotations";

export { strokePath };
export type { Point };

export const PAGE_UNITS = 1000;
export type MarkKind = PaperMark["kind"];
export type InkTool = "read" | MarkKind | "eraser";
/** A mark with typed points (the generated response type reads tuples as `number[][]`). */
export type Mark = Omit<PaperMark, "points"> & { points: Point[] };

export function asMarks(marks: readonly { points: number[][] }[]): Mark[] {
  return marks as unknown as Mark[];
}

export const PEN_COLORS = ["#1f2937", "#2563eb", "#dc2626", "#0d9488"] as const;
export const HIGHLIGHT_COLORS = ["#facc15", "#4ade80", "#f472b6", "#60a5fa"] as const;
export const WIDTHS: Record<MarkKind, number> = { pen: 3, highlighter: 22, underline: 3, text: 1 };
export const TEXT_SIZE = 18;
export const HIGHLIGHT_OPACITY = 0.35;
export const ERASER_RADIUS = 10;
const MAX_HISTORY = 100;

/** Draw order: highlights under ink, typed notes on top; same layer keeps drawing order. */
export const LAYER_OF: Record<MarkKind, "highlight" | "ink" | "notes"> = {
  highlighter: "highlight",
  pen: "ink",
  underline: "ink",
  text: "notes",
};
const LAYER_ORDER = { highlight: 0, ink: 1, notes: 2 } as const;
export type Layer = keyof typeof LAYER_ORDER;

export function layered(marks: readonly Mark[], hidden: ReadonlySet<Layer> = new Set()): Mark[] {
  return marks
    .map((mark, index) => ({ mark, index }))
    .filter(({ mark }) => !hidden.has(LAYER_OF[mark.kind]))
    .sort(
      (a, b) =>
        LAYER_ORDER[LAYER_OF[a.mark.kind]] - LAYER_ORDER[LAYER_OF[b.mark.kind]] || a.index - b.index,
    )
    .map(({ mark }) => mark);
}

type Change = { before: Mark[]; after: Mark[]; gesture?: string };
export type PageInk = { marks: Mark[]; undo: Change[]; redo: Change[] };
export const EMPTY_PAGE: PageInk = { marks: [], undo: [], redo: [] };

function apply(state: PageInk, after: Mark[], gesture?: string): PageInk {
  const undo = [...state.undo, { before: state.marks, after, gesture }];
  return { marks: after, undo: undo.slice(-MAX_HISTORY), redo: [] };
}

export function addMark(state: PageInk, mark: Mark): PageInk {
  if (mark.points.length === 0) return state;
  if (mark.kind === "text" && !mark.text?.trim()) return state;
  return apply(state, [...state.marks, mark]);
}

function hitsMark(mark: Mark, point: Point, radius: number): boolean {
  if (mark.kind === "text") {
    // A note is hit anywhere on its (approximate) text box.
    const [x, y] = mark.points[0];
    const w = Math.max(20, (mark.text?.length ?? 0) * TEXT_SIZE * 0.55);
    return point[0] >= x - radius && point[0] <= x + w + radius && point[1] >= y - TEXT_SIZE - radius && point[1] <= y + radius;
  }
  return hitsStroke({ id: mark.mark_id, tool: "pen", color: mark.color, width: mark.width, points: mark.points }, point, radius);
}

/** Remove marks under `point`. One eraser drag (`gesture`) is one undo step. */
export function eraseAt(state: PageInk, point: Point, gesture: string, radius = ERASER_RADIUS): PageInk {
  const kept = state.marks.filter((m) => !hitsMark(m, point, radius));
  if (kept.length === state.marks.length) return state;
  const last = state.undo.at(-1);
  if (last && last.gesture === gesture) {
    const undo = [...state.undo.slice(0, -1), { ...last, after: kept }];
    return { marks: kept, undo, redo: [] };
  }
  return apply(state, kept, gesture);
}

export function clearPage(state: PageInk): PageInk {
  return state.marks.length ? apply(state, []) : state;
}

export function undo(state: PageInk): PageInk {
  const last = state.undo.at(-1);
  if (!last) return state;
  return { marks: last.before, undo: state.undo.slice(0, -1), redo: [...state.redo, last] };
}

export function redo(state: PageInk): PageInk {
  const next = state.redo.at(-1);
  if (!next) return state;
  return { marks: next.after, undo: [...state.undo, next], redo: state.redo.slice(0, -1) };
}

/** Underlines are straight and level: keep the start, take the end's x. */
export function underlinePoints(start: Point, end: Point): [Point, Point] {
  return [start, [end[0], start[1]]];
}

/** Drop points closer than `min` units to the previous one (keeps saves small). */
export function thin(points: Point[], min = 1.5): Point[] {
  const out: Point[] = [];
  for (const p of points) {
    const last = out.at(-1);
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) >= min) out.push(p);
  }
  return out;
}

/** Screen position inside the page box → page units. */
export function toPageUnits(clientX: number, clientY: number, box: { left: number; top: number; width: number }): Point {
  const scale = PAGE_UNITS / box.width;
  const round = (n: number) => Math.round(n * 10) / 10;
  return [round((clientX - box.left) * scale), round((clientY - box.top) * scale)];
}

let counter = 0;
export function newMarkId(): string {
  counter += 1;
  return `mk_${Date.now().toString(36)}_${counter}`;
}

export function sameMarks(a: readonly Mark[], b: readonly Mark[]): boolean {
  return a.length === b.length && a.every((m, i) => m === b[i] || JSON.stringify(m) === JSON.stringify(b[i]));
}
