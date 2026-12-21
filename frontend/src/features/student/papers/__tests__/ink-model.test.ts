import { describe, expect, it } from "vitest";

import {
  addMark,
  clearPage,
  EMPTY_PAGE,
  eraseAt,
  layered,
  redo,
  thin,
  toPageUnits,
  underlinePoints,
  undo,
  type Mark,
} from "../ink-model";

const mark = (id: string, kind: Mark["kind"] = "pen", points: Mark["points"] = [[100, 100], [200, 100]], text: string | null = null): Mark => ({
  mark_id: id,
  kind,
  color: "#1f2937",
  width: kind === "highlighter" ? 22 : 3,
  points,
  text,
  created_at: "2026-12-18T09:00:00Z",
});

describe("ink-model", () => {
  it("adds marks and undoes and redoes them exactly", () => {
    let s = addMark(EMPTY_PAGE, mark("mk_1"));
    s = addMark(s, mark("mk_2"));
    s = undo(s);
    expect(s.marks.map((m) => m.mark_id)).toEqual(["mk_1"]);
    s = redo(s);
    expect(s.marks.map((m) => m.mark_id)).toEqual(["mk_1", "mk_2"]);
    expect(redo(s)).toBe(s); // nothing left to redo
  });

  it("a new mark clears the redo stack", () => {
    let s = addMark(addMark(EMPTY_PAGE, mark("mk_1")), mark("mk_2"));
    s = undo(s);
    s = addMark(s, mark("mk_3"));
    expect(s.redo).toEqual([]);
    expect(s.marks.map((m) => m.mark_id)).toEqual(["mk_1", "mk_3"]);
  });

  it("erases under the pointer, one drag is one undo step", () => {
    let s = addMark(addMark(EMPTY_PAGE, mark("mk_a", "pen", [[0, 0], [100, 0]])), mark("mk_b", "pen", [[0, 500], [100, 500]]));
    s = eraseAt(s, [50, 2], "g1");
    s = eraseAt(s, [50, 498], "g1");
    expect(s.marks).toEqual([]);
    s = undo(s);
    expect(s.marks.map((m) => m.mark_id)).toEqual(["mk_a", "mk_b"]);
    expect(eraseAt(s, [900, 900], "g2")).toBe(s); // missing everything changes nothing
  });

  it("erases a typed note by its text box", () => {
    const s = addMark(EMPTY_PAGE, mark("mk_t", "text", [[100, 200]], "check this"));
    expect(eraseAt(s, [130, 195], "g").marks).toEqual([]);
  });

  it("ignores empty notes and clears a page in one undoable step", () => {
    expect(addMark(EMPTY_PAGE, mark("mk_t", "text", [[1, 1]], "  "))).toBe(EMPTY_PAGE);
    const s = clearPage(addMark(EMPTY_PAGE, mark("mk_1")));
    expect(s.marks).toEqual([]);
    expect(undo(s).marks).toHaveLength(1);
  });

  it("draws highlights under ink and notes on top, and hides layers", () => {
    const marks = [mark("mk_pen"), mark("mk_note", "text", [[1, 1]], "n"), mark("mk_hl", "highlighter")];
    expect(layered(marks).map((m) => m.mark_id)).toEqual(["mk_hl", "mk_pen", "mk_note"]);
    expect(layered(marks, new Set(["highlight"])).map((m) => m.mark_id)).toEqual(["mk_pen", "mk_note"]);
  });

  it("keeps marks aligned: page units do not depend on zoom", () => {
    const small = toPageUnits(150, 100, { left: 100, top: 50, width: 500 });
    const large = toPageUnits(200, 150, { left: 100, top: 50, width: 1000 });
    expect(small).toEqual([100, 100]);
    expect(large).toEqual(small);
  });

  it("underlines are level and strokes are thinned", () => {
    expect(underlinePoints([10, 50], [300, 80])).toEqual([[10, 50], [300, 50]]);
    expect(thin([[0, 0], [0.5, 0], [3, 0], [3.2, 0]])).toEqual([[0, 0], [3, 0]]);
  });
});
