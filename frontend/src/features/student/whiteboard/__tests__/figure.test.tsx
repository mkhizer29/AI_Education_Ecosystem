import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import type { ChatMessage } from "@/lib/api/types";

import { aimAngle } from "../../classroom/tutor-avatar";
import { AIBoard } from "../ai-board";
import { activeKeyAt, boardAt, buildTimeline } from "../board-model";
import { parseVisual } from "../visuals/registry";

const part = (id: string, label?: string, extra: Record<string, unknown> = {}) => ({
  id,
  shape: "ellipse",
  x: 3,
  y: 3,
  rx: 1,
  ry: 0.8,
  label,
  ...extra,
});

/** The opening of the cell lesson: a cell drawn in layers over several beats. */
const cellMessage = {
  message_id: "msg_1",
  role: "instructor",
  text: "Let's draw an animal cell.",
  whiteboard_actions: [
    { type: "draw_figure", action_id: "wb_001", title: "An animal cell", parts: [part("membrane", "Cell membrane", { shape: "blob", rx: 3, ry: 2.8 })], layer_of: null },
    { type: "draw_figure", action_id: "wb_002", title: null, parts: [part("nucleus", "Nucleus", { fill: "purple", detail: "nucleolus" })], layer_of: "wb_001" },
    {
      type: "draw_figure",
      action_id: "wb_003",
      title: null,
      parts: [part("mito_a", undefined, { fill: "orange", detail: "cristae" }), part("mito_b", "Mitochondrion", { fill: "orange", detail: "cristae", rotate: 25 })],
      layer_of: "wb_001",
    },
    { type: "write_text", action_id: "wb_004", text: "Nucleus = control" },
  ],
} as unknown as ChatMessage;

describe("figures built up in layers", () => {
  const timeline = buildTimeline([cellMessage]);

  it("merges each layer into the first figure instead of drawing a new one", () => {
    const board = boardAt(timeline, 3);
    expect(board).toHaveLength(1);
    const spec = board[0].spec!;
    expect(spec.type).toBe("draw_figure");
    if (spec.type !== "draw_figure") return;
    expect(spec.parts.map((p) => p.id)).toEqual(["membrane", "nucleus", "mito_a", "mito_b"]);
    expect(spec.title).toBe("An animal cell");
    expect(spec.active).toBe("mito_b"); // the last labelled part added
  });

  it("knows which item the tutor is working on", () => {
    expect(activeKeyAt(timeline, 0)).toBeNull();
    expect(activeKeyAt(timeline, 1)).toBe("msg_1:wb_001");
    expect(activeKeyAt(timeline, 2)).toBe("msg_1:wb_001"); // a layer -> its figure
    expect(activeKeyAt(timeline, 4)).toBe("msg_1:wb_004");
  });

  it("marks the newest label as the board's active element", () => {
    const { container, rerender } = render(<AIBoard timeline={timeline} upTo={2} onUpToChange={() => {}} />);
    const active = () => [...container.querySelectorAll("[data-board-active]")].map((e) => e.textContent);
    expect(active()).toEqual(["Nucleus"]);
    rerender(<AIBoard timeline={timeline} upTo={3} onUpToChange={() => {}} />);
    expect(active()).toEqual(["Mitochondrion"]);
    expect(container.querySelector("[data-part='nucleus']")!.getAttribute("class")).not.toContain("fig-new"); // already drawn
    rerender(<AIBoard timeline={timeline} upTo={4} onUpToChange={() => {}} />);
    expect(active()).toEqual(["Nucleus = control"]);
  });

  it("rejects malformed parts instead of rendering them", () => {
    expect(parseVisual({ type: "draw_figure", parts: [{ id: "Bad Id", x: 1, y: 1, rx: 1, ry: 1 }] })).toBeNull();
    const spec = parseVisual({
      type: "draw_figure",
      parts: [part("ok", "A label that is far too long for the board"), { id: "far", x: 99, y: 1, rx: 1, ry: 1 }],
    });
    expect(spec?.type === "draw_figure" && spec.parts.map((p) => [p.id, p.label])).toEqual([["ok", undefined]]);
  });
});

describe("aimAngle: the marker arm points from the shoulder at the active label", () => {
  const shoulder = { x: 500, y: 500 };
  it("points out towards the board, up, or down-left", () => {
    expect(aimAngle(shoulder, { x: 100, y: 500 })).toBeCloseTo(90); // straight left
    expect(aimAngle(shoulder, { x: 100, y: 100 })).toBeCloseTo(135); // up and left
    expect(aimAngle(shoulder, { x: 500, y: 100 })).toBeCloseTo(180); // straight up
    expect(aimAngle(shoulder, { x: 520, y: 100 })).toBeGreaterThan(180); // just right of up (phones)
  });
  it("stays within a natural range", () => {
    expect(aimAngle(shoulder, { x: 500, y: 900 })).toBe(35); // below: arm stays out a little
    expect(aimAngle(shoulder, { x: 900, y: 500 })).toBe(35); // behind the character
  });
});
