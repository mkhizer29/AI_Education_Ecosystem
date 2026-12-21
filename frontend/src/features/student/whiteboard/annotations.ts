/**
 * Student annotations: a small, pure model (no React) so it can be tested and reused by the
 * P05 practice workspace.
 *
 * Coordinates: every point is in "board units", where the surface is always 1000 units wide
 * and the height scales with it (y is also measured in width units). Strokes therefore stay
 * aligned with the board when its size changes, instead of being tied to screen pixels.
 */

export type DrawTool = "pen" | "highlighter";
export type Tool = "read" | DrawTool | "eraser";
export type Point = [number, number];

export type Stroke = {
  id: string;
  tool: DrawTool;
  color: string;
  width: number;
  points: Point[];
};

type HistoryEntry =
  | { type: "add"; id: string }
  | { type: "erase"; gesture: string; before: Stroke[] }
  | { type: "clear"; before: Stroke[] };

export type AnnotationState = { strokes: Stroke[]; history: HistoryEntry[] };

export const BOARD_WIDTH = 1000;
export const EMPTY: AnnotationState = { strokes: [], history: [] };
export const PEN_WIDTH = 3;
export const HIGHLIGHTER_WIDTH = 22;
export const HIGHLIGHTER_OPACITY = 0.35;
export const ERASER_RADIUS = 10;
const MAX_HISTORY = 100;

// First pen colour is a mid teal so marks show on both the light and the dark theme.
export const PEN_COLORS = ["#0d9488", "#dc2626", "#2563eb"] as const;
export const HIGHLIGHTER_COLORS = ["#facc15", "#4ade80", "#f472b6", "#60a5fa"] as const;

let counter = 0;
export function newStrokeId(): string {
  counter += 1;
  return `stroke_${Date.now().toString(36)}_${counter}`;
}

function pushHistory(history: HistoryEntry[], entry: HistoryEntry): HistoryEntry[] {
  const next = [...history, entry];
  return next.length > MAX_HISTORY ? next.slice(next.length - MAX_HISTORY) : next;
}

export function addStroke(state: AnnotationState, stroke: Stroke): AnnotationState {
  if (stroke.points.length === 0) return state;
  return { strokes: [...state.strokes, stroke], history: pushHistory(state.history, { type: "add", id: stroke.id }) };
}

function distanceToSegment(p: Point, a: Point, b: Point): number {
  const [px, py] = p;
  const [ax, ay] = a;
  const [bx, by] = b;
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

export function hitsStroke(stroke: Stroke, point: Point, radius = ERASER_RADIUS): boolean {
  const reach = radius + stroke.width / 2;
  const pts = stroke.points;
  if (pts.length === 1) return Math.hypot(point[0] - pts[0][0], point[1] - pts[0][1]) <= reach;
  for (let i = 1; i < pts.length; i++) {
    if (distanceToSegment(point, pts[i - 1], pts[i]) <= reach) return true;
  }
  return false;
}

/**
 * Remove the student's strokes under `point`. Calls with the same `gesture` (one eraser drag)
 * are merged into one undo step.
 */
export function eraseAt(
  state: AnnotationState,
  point: Point,
  gesture: string,
  radius = ERASER_RADIUS,
): AnnotationState {
  const kept = state.strokes.filter((stroke) => !hitsStroke(stroke, point, radius));
  if (kept.length === state.strokes.length) return state;
  const last = state.history.at(-1);
  if (last?.type === "erase" && last.gesture === gesture) {
    return { strokes: kept, history: state.history }; // same drag: keep the original snapshot
  }
  return { strokes: kept, history: pushHistory(state.history, { type: "erase", gesture, before: state.strokes }) };
}

export function clearAll(state: AnnotationState): AnnotationState {
  if (state.strokes.length === 0) return state;
  return { strokes: [], history: pushHistory(state.history, { type: "clear", before: state.strokes }) };
}

/** Undo the latest add / erase / clear. */
export function undo(state: AnnotationState): AnnotationState {
  const last = state.history.at(-1);
  if (!last) return state;
  const history = state.history.slice(0, -1);
  if (last.type === "add") return { strokes: state.strokes.filter((s) => s.id !== last.id), history };
  // erase / clear: restore the marks exactly as they were before that action
  return { strokes: last.before, history };
}

/** SVG path for a stroke (straight segments between sampled points). */
export function strokePath(points: readonly Point[]): string {
  if (points.length === 0) return "";
  const [first, ...rest] = points;
  const fmt = (n: number) => Math.round(n * 10) / 10;
  if (rest.length === 0) return `M${fmt(first[0])} ${fmt(first[1])}l0.01 0`;
  return `M${fmt(first[0])} ${fmt(first[1])}` + rest.map(([x, y]) => `L${fmt(x)} ${fmt(y)}`).join("");
}

// --- Persistence (sessionStorage: survives refresh in this tab, not shared across tabs) ---

const VERSION = 1;

function isStroke(value: unknown): value is Stroke {
  if (typeof value !== "object" || value === null) return false;
  const s = value as Record<string, unknown>;
  return (
    typeof s.id === "string" &&
    (s.tool === "pen" || s.tool === "highlighter") &&
    typeof s.color === "string" &&
    typeof s.width === "number" &&
    Array.isArray(s.points) &&
    s.points.every((p) => Array.isArray(p) && p.length === 2 && p.every((n) => Number.isFinite(n)))
  );
}

export function serialize(state: AnnotationState): string {
  return JSON.stringify({ v: VERSION, strokes: state.strokes });
}

/** Parse stored annotations; anything unreadable gives an empty board (undo history is not kept). */
export function parse(raw: string | null): AnnotationState {
  if (!raw) return EMPTY;
  try {
    const data = JSON.parse(raw) as { v?: unknown; strokes?: unknown };
    if (data.v !== VERSION || !Array.isArray(data.strokes)) return EMPTY;
    return { strokes: data.strokes.filter(isStroke), history: [] };
  } catch {
    return EMPTY;
  }
}

export function annotationStorageKey(parts: {
  studentId: string;
  lessonId: string;
  surface: string;
  sessionId?: string | null;
}): string {
  return ["aiee.annotations", parts.studentId, parts.lessonId, parts.surface, parts.sessionId ?? "-"].join(":");
}

export function loadAnnotations(key: string): AnnotationState {
  try {
    return parse(window.sessionStorage.getItem(key));
  } catch {
    return EMPTY;
  }
}

export function saveAnnotations(key: string, state: AnnotationState): void {
  try {
    if (state.strokes.length === 0) window.sessionStorage.removeItem(key);
    else window.sessionStorage.setItem(key, serialize(state));
  } catch {
    // storage unavailable or full: annotations still work until the page is closed
  }
}
