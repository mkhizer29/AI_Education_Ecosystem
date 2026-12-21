/**
 * Reading a student's mark on the tutor's board (FYP-25): which gesture it is, and which board
 * item it points at, with how sure we are. Pure geometry, no DOM, so it can be tested.
 *
 * Gestures that ask about an item:
 * - circle: a closed loop around it (pen);
 * - underline: a flat line just under it (pen);
 * - highlight: a highlighter stroke over it.
 * Anything else (a note, a doodle) is just a mark and asks nothing.
 *
 * Confidence is 0-1. Two items scoring nearly the same (a circle round two lines) lowers it, so an
 * unclear mark is never taken to mean one of them: the classroom asks the student to tap instead.
 */
import type { Point, Stroke } from "./annotations";

export type Gesture = "circle" | "underline" | "highlight";
export type Box = { left: number; top: number; right: number; bottom: number };
export type Candidate = { key: string; box: Box };
export type Target = { key: string; confidence: number };

/** Below this a mark is not taken to mean an item (the server uses the same threshold). */
export const MARK_CONFIDENCE = 0.6;

export function boxOf(points: readonly Point[]): Box {
  const xs = points.map((p) => p[0]);
  const ys = points.map((p) => p[1]);
  return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
}

const width = (b: Box) => Math.max(0, b.right - b.left);
const height = (b: Box) => Math.max(0, b.bottom - b.top);
const area = (b: Box) => width(b) * height(b);
function overlap(a: Box, b: Box): number {
  const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return w > 0 && h > 0 ? w * h : 0;
}
function overlapX(a: Box, b: Box): number {
  return Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
}

/** What kind of mark a stroke is, or null for a plain note or doodle. */
export function gestureOf(stroke: Pick<Stroke, "tool" | "points">): Gesture | null {
  const pts = stroke.points;
  if (pts.length < 3) return null;
  const box = boxOf(pts);
  const w = width(box);
  const h = height(box);
  if (stroke.tool === "highlighter") return w >= 20 ? "highlight" : null;
  const [sx, sy] = pts[0];
  const [ex, ey] = pts[pts.length - 1];
  const gap = Math.hypot(ex - sx, ey - sy);
  const span = Math.hypot(w, h);
  if (w >= 15 && h >= 10 && gap <= span * 0.35 && pts.length >= 8) return "circle";
  if (w >= 30 && h <= Math.max(10, w * 0.2)) return "underline";
  return null;
}

function score(gesture: Gesture, mark: Box, item: Box): number {
  const itemArea = area(item);
  if (itemArea <= 0) return 0;
  if (gesture === "underline") {
    // Just below the item's text, running along most of it.
    const below = (mark.top + mark.bottom) / 2 - item.bottom;
    const near = below >= -height(item) * 0.5 && below <= Math.max(18, height(item) * 0.8);
    if (!near) return 0;
    const along = overlapX(mark, item) / Math.max(1, Math.min(width(item), width(mark)));
    const closeness = 1 - Math.abs(below) / Math.max(18, height(item) * 0.8);
    return Math.min(1, along) * (0.6 + 0.4 * Math.max(0, closeness));
  }
  const shared = overlap(mark, item);
  if (shared <= 0) return 0;
  const covered = shared / itemArea; // how much of the item the mark takes in
  const focused = shared / Math.max(1, area(mark)); // how much of the mark is the item
  if (gesture === "circle") return Math.min(1, covered) * Math.pow(Math.min(1, focused), 0.25);
  return Math.min(1, 0.5 * covered + 0.5 * focused); // highlight: over the item's text
}

/** The board item a mark points at, and how sure that is (null when it points at nothing). */
export function targetOf(gesture: Gesture, mark: Box, items: readonly Candidate[]): Target | null {
  const ranked = items
    .map((c) => ({ key: c.key, s: score(gesture, mark, c.box) }))
    .filter((r) => r.s > 0.05)
    .sort((a, b) => b.s - a.s);
  if (ranked.length === 0) return null;
  const [best, second] = ranked;
  // A close second means the mark could be either: be less sure.
  const ambiguity = second ? Math.max(0, (second.s / best.s - 0.5) / 0.5) : 0;
  return { key: best.key, confidence: Math.round(best.s * (1 - 0.6 * ambiguity) * 100) / 100 };
}
