import { describe, expect, it } from "vitest";

import type { Annotation } from "@/lib/api/types";

import type { Stroke } from "../../whiteboard/annotations";
import {
  annotationIdFor,
  annotationToStroke,
  buildAnnotationList,
  splitAnnotations,
  strokeToAnnotation,
} from "../practice-annotations";

const pen: Stroke = { id: "stroke_abc_1", tool: "pen", color: "#12302b", width: 3, points: [[10.04, 20.06], [30, 40]] };
const marker: Stroke = { id: "stroke_abc_2", tool: "highlighter", color: "#facc15", width: 22, points: [[5, 5], [80, 5]] };

describe("stroke <-> Annotation", () => {
  it("maps pen to freehand and highlighter to highlight, keeping id and timestamp", () => {
    const a = strokeToAnnotation(pen, "question", { annotationId: "ann_abc_1", createdAt: "2026-11-19T10:00:00Z" });
    expect(a).toEqual({
      annotation_id: "ann_abc_1",
      target: "question",
      kind: "freehand",
      data: { format: "stroke-v1", tool: "pen", color: "#12302b", width: 3, board_width: 1000, points: [[10, 20.1], [30, 40]] },
      created_at: "2026-11-19T10:00:00Z",
    });
    expect(strokeToAnnotation(marker, "whiteboard", { annotationId: "ann_x", createdAt: "t" }).kind).toBe("highlight");
  });

  it("annotation IDs match the contract pattern", () => {
    expect(annotationIdFor("stroke_LQ9-x_12")).toMatch(/^ann_[a-z0-9_]+$/);
  });

  it("reads strokes back and scales other board widths", () => {
    const back = annotationToStroke(strokeToAnnotation(pen, "question", { annotationId: "ann_abc_1", createdAt: "t" }));
    expect(back).toMatchObject({ id: "ann_abc_1", tool: "pen", points: [[10, 20.1], [30, 40]] });
    const half = annotationToStroke({
      annotation_id: "ann_h",
      target: "question",
      kind: "freehand",
      data: { format: "stroke-v1", tool: "pen", color: "#000", width: 2, board_width: 500, points: [[10, 10]] },
      created_at: "t",
    });
    expect(half?.points).toEqual([[20, 20]]);
    expect(half?.width).toBe(4);
  });

  it("keeps annotations it doesn't understand, untouched, on every save", () => {
    const note: Annotation = {
      annotation_id: "ann_note",
      target: "question",
      kind: "text_note",
      data: { text: "remember the sign" },
      created_at: "2026-11-19T09:00:00Z",
    };
    const saved = strokeToAnnotation(pen, "whiteboard", { annotationId: "ann_abc_1", createdAt: "2026-11-19T10:00:00Z" });
    const split = splitAnnotations([note, saved]);
    expect(split.others).toEqual([note]);
    expect(split.strokes.whiteboard).toHaveLength(1);
    const list = buildAnnotationList(split.strokes, split.meta, split.others, () => "NOW");
    expect(list[0]).toEqual(note);
    expect(list[1]).toEqual(saved); // same id and original created_at
  });
});
