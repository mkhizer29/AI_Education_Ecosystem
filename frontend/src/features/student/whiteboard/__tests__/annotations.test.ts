import { describe, expect, it } from "vitest";

import {
  addStroke,
  annotationStorageKey,
  clearAll,
  EMPTY,
  eraseAt,
  hitsStroke,
  loadAnnotations,
  parse,
  saveAnnotations,
  serialize,
  undo,
  type Stroke,
} from "../annotations";

const stroke = (id: string, points: [number, number][], tool: Stroke["tool"] = "pen"): Stroke => ({
  id,
  tool,
  color: "#12302b",
  width: tool === "pen" ? 3 : 22,
  points,
});

describe("annotation model", () => {
  it("adds strokes and ignores empty ones", () => {
    const s = addStroke(addStroke(EMPTY, stroke("a", [[0, 0], [10, 0]])), stroke("b", []));
    expect(s.strokes.map((x) => x.id)).toEqual(["a"]);
  });

  it("hit-tests along the stroke, not just its points", () => {
    const line = stroke("a", [[0, 0], [100, 0]]);
    expect(hitsStroke(line, [50, 5])).toBe(true);
    expect(hitsStroke(line, [50, 40])).toBe(false);
  });

  it("erases only strokes under the eraser; one drag is one undo step", () => {
    let s = addStroke(EMPTY, stroke("a", [[0, 0], [100, 0]]));
    s = addStroke(s, stroke("b", [[0, 200], [100, 200]]));
    s = addStroke(s, stroke("c", [[0, 400], [100, 400]]));
    s = eraseAt(s, [50, 0], "g1");
    s = eraseAt(s, [50, 200], "g1");
    expect(s.strokes.map((x) => x.id)).toEqual(["c"]);
    s = undo(s);
    expect(s.strokes.map((x) => x.id)).toEqual(["a", "b", "c"]); // original order restored
  });

  it("undo removes the latest stroke", () => {
    let s = addStroke(EMPTY, stroke("a", [[0, 0]]));
    s = addStroke(s, stroke("b", [[5, 5]]));
    s = undo(s);
    expect(s.strokes.map((x) => x.id)).toEqual(["a"]);
    expect(undo(undo(s))).toEqual({ strokes: [], history: [] });
  });

  it("clear removes every mark and can be undone", () => {
    let s = addStroke(EMPTY, stroke("a", [[0, 0]]));
    s = clearAll(s);
    expect(s.strokes).toEqual([]);
    expect(undo(s).strokes.map((x) => x.id)).toEqual(["a"]);
  });
});

describe("persistence", () => {
  it("round-trips strokes and rejects broken data", () => {
    const s = addStroke(EMPTY, stroke("a", [[1.5, 2.5], [3, 4]], "highlighter"));
    expect(parse(serialize(s)).strokes).toEqual(s.strokes);
    expect(parse("not json")).toEqual(EMPTY);
    expect(parse(JSON.stringify({ v: 99, strokes: [] }))).toEqual(EMPTY);
    expect(parse(JSON.stringify({ v: 1, strokes: [{ id: 1 }] })).strokes).toEqual([]);
  });

  it("keys separate students, lessons, surfaces and sessions", () => {
    const base = { studentId: "stu_a", lessonId: "lesson_1", surface: "live", sessionId: "ses_1" };
    const keys = new Set([
      annotationStorageKey(base),
      annotationStorageKey({ ...base, lessonId: "lesson_2" }),
      annotationStorageKey({ ...base, sessionId: "ses_2" }),
      annotationStorageKey({ ...base, surface: "example" }),
      annotationStorageKey({ ...base, studentId: "stu_b" }),
    ]);
    expect(keys.size).toBe(5);
  });

  it("saves to sessionStorage and removes the entry when empty", () => {
    const key = "aiee.annotations:test";
    saveAnnotations(key, addStroke(EMPTY, stroke("a", [[0, 0]])));
    expect(loadAnnotations(key).strokes).toHaveLength(1);
    saveAnnotations(key, EMPTY);
    expect(window.sessionStorage.getItem(key)).toBeNull();
  });
});
