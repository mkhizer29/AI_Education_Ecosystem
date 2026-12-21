import { describe, expect, it } from "vitest";

import type { Point } from "../annotations";
import { gestureOf, MARK_CONFIDENCE, targetOf, type Box } from "../board-marks";

const ring = (cx: number, cy: number, rx: number, ry: number, n = 24): Point[] =>
  Array.from({ length: n + 1 }, (_, i) => [cx + rx * Math.cos((2 * Math.PI * i) / n), cy + ry * Math.sin((2 * Math.PI * i) / n)]);
const line = (x1: number, x2: number, y: number, n = 10): Point[] =>
  Array.from({ length: n }, (_, i) => [x1 + ((x2 - x1) * i) / (n - 1), y + (i % 2)]);
const box = (left: number, top: number, right: number, bottom: number): Box => ({ left, top, right, bottom });

// Three lines of notes, 40 units apart.
const LINES = [
  { key: "m:wb_001", box: box(40, 100, 600, 130) },
  { key: "m:wb_002", box: box(40, 140, 520, 170) },
  { key: "m:wb_003", box: box(40, 180, 640, 210) },
];

describe("reading a mark on the board", () => {
  it("tells circles, underlines and highlights from plain notes", () => {
    expect(gestureOf({ tool: "pen", points: ring(300, 155, 300, 30) })).toBe("circle");
    expect(gestureOf({ tool: "pen", points: line(40, 500, 176) })).toBe("underline");
    expect(gestureOf({ tool: "highlighter", points: line(40, 500, 155) })).toBe("highlight");
    expect(gestureOf({ tool: "pen", points: [[10, 10], [60, 80], [20, 140], [90, 200]] })).toBeNull(); // a scribble
    expect(gestureOf({ tool: "pen", points: [[5, 5], [6, 6]] })).toBeNull(); // a dot
  });

  it("is sure when a mark clearly picks one line", () => {
    const circled = targetOf("circle", box(20, 132, 560, 178), LINES);
    expect(circled?.key).toBe("m:wb_002");
    expect(circled!.confidence).toBeGreaterThanOrEqual(MARK_CONFIDENCE);
    const underlined = targetOf("underline", box(40, 172, 500, 178), LINES);
    expect(underlined?.key).toBe("m:wb_002");
    expect(underlined!.confidence).toBeGreaterThanOrEqual(MARK_CONFIDENCE);
    const highlighted = targetOf("highlight", box(40, 182, 620, 208), LINES);
    expect(highlighted?.key).toBe("m:wb_003");
    expect(highlighted!.confidence).toBeGreaterThanOrEqual(MARK_CONFIDENCE);
  });

  it("is unsure when a mark could mean two lines, and finds nothing in empty space", () => {
    const both = targetOf("circle", box(20, 95, 650, 175), LINES);
    expect(both!.confidence).toBeLessThan(MARK_CONFIDENCE);
    const between = targetOf("highlight", box(40, 120, 520, 150), LINES);
    expect(between!.confidence).toBeLessThan(MARK_CONFIDENCE);
    expect(targetOf("circle", box(700, 400, 900, 500), LINES)).toBeNull();
  });
});
