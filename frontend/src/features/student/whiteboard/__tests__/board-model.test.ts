import { describe, expect, it } from "vitest";

import type { ChatMessage } from "@/lib/api/types";

import { boardAt, buildTimeline, toOp } from "../board-model";

type Actions = ChatMessage["whiteboard_actions"];

function instructor(id: string, actions: unknown[]): ChatMessage {
  return {
    message_id: id,
    session_id: "ses_0123456789abcdef",
    role: "instructor",
    text: "...",
    input_mode: null,
    speech_text: "...",
    whiteboard_actions: actions as Actions,
    created_at: "2026-11-18T09:00:00Z",
  };
}

const math = (id: string, latex: string, label: string | null = null) => ({ type: "write_math", action_id: id, latex, label });
const text = (id: string, t: string) => ({ type: "write_text", action_id: id, text: t });
const highlight = (id: string, target: string, color = "yellow", note: string | null = null) => ({
  type: "highlight",
  action_id: id,
  target_action_id: target,
  color,
  note,
});
const clear = (id: string) => ({ type: "clear", action_id: id });

describe("buildTimeline", () => {
  it("keeps instructor actions in order and skips student messages", () => {
    const messages: ChatMessage[] = [
      { ...instructor("msg_student", [math("wb_001", "x")]), role: "student" },
      instructor("msg_a", [math("wb_001", "2x + y = 10"), text("wb_002", "Add the equations")]),
    ];
    expect(buildTimeline(messages).map((op) => op.key)).toEqual(["msg_a:wb_001", "msg_a:wb_002"]);
  });

  it("drops invalid or unknown actions without throwing", () => {
    const ops = buildTimeline([
      instructor("msg_a", [
        math("wb_001", ""),
        { type: "draw_graph", action_id: "wb_002" },
        { type: "write_text", action_id: "", text: "no id" },
        null,
        "nonsense",
        highlight("wb_003", ""),
        math("wb_004", "x = 4"),
      ]),
    ]);
    expect(ops.map((op) => op.key)).toEqual(["msg_a:wb_004"]);
  });

  it("does not duplicate actions when the same message appears twice (restore + append)", () => {
    const m = instructor("msg_a", [math("wb_001", "x = 4")]);
    expect(buildTimeline([m, m])).toHaveLength(1);
  });

  it("defaults an unknown highlight colour to yellow", () => {
    expect(toOp("msg_a", highlight("wb_002", "wb_001", "purple"))).toMatchObject({ color: "yellow" });
  });
});

describe("boardAt", () => {
  it("renders math and text, and applies highlights to the target", () => {
    const timeline = buildTimeline([
      instructor("msg_a", [
        math("wb_001", "2x + y = 10", "Equation 1"),
        math("wb_002", "x - y = 2", "Equation 2"),
        highlight("wb_003", "wb_002", "green", "opposite y terms"),
      ]),
    ]);
    const items = boardAt(timeline);
    expect(items.map((i) => i.latex)).toEqual(["2x + y = 10", "x - y = 2"]);
    expect(items[0].label).toBe("Equation 1");
    expect(items[0].highlight).toBeNull();
    expect(items[1].highlight).toEqual({ color: "green", note: "opposite y terms" });
  });

  it("same action IDs in different replies never collide; highlights stay in their own reply", () => {
    const timeline = buildTimeline([
      instructor("msg_a", [math("wb_001", "2x + y = 10")]),
      instructor("msg_b", [math("wb_001", "3x = 12"), highlight("wb_002", "wb_001", "red")]),
    ]);
    const items = boardAt(timeline);
    expect(items.map((i) => i.key)).toEqual(["msg_a:wb_001", "msg_b:wb_001"]);
    expect(items[0].highlight).toBeNull(); // the first reply's wb_001 is NOT highlighted
    expect(items[1].highlight?.color).toBe("red");
  });

  it("a highlight whose target doesn't exist in its reply is ignored", () => {
    const timeline = buildTimeline([
      instructor("msg_a", [math("wb_001", "x")]),
      instructor("msg_b", [highlight("wb_001", "wb_009")]),
    ]);
    expect(boardAt(timeline).every((i) => i.highlight === null)).toBe(true);
  });

  it("clear removes earlier AI content only up to that point", () => {
    const timeline = buildTimeline([
      instructor("msg_a", [math("wb_001", "old")]),
      instructor("msg_b", [math("wb_001", "before"), clear("wb_002"), math("wb_003", "after")]),
    ]);
    expect(boardAt(timeline).map((i) => i.latex)).toEqual(["after"]);
    expect(boardAt(timeline, 2).map((i) => i.latex)).toEqual(["old", "before"]);
    expect(boardAt(timeline, 3)).toEqual([]);
  });

  it("replaying a prefix shows the board step by step", () => {
    const timeline = buildTimeline([
      instructor("msg_a", [math("wb_001", "a"), math("wb_002", "b"), highlight("wb_003", "wb_001")]),
    ]);
    expect(boardAt(timeline, 0)).toEqual([]);
    expect(boardAt(timeline, 1).map((i) => i.latex)).toEqual(["a"]);
    expect(boardAt(timeline, 2)[0].highlight).toBeNull();
    expect(boardAt(timeline, 3)[0].highlight).not.toBeNull();
  });

  it("restoring the same history rebuilds an identical board", () => {
    const history = [
      instructor("msg_a", [math("wb_001", "2x + y = 10"), highlight("wb_002", "wb_001")]),
      instructor("msg_b", [text("wb_001", "Now substitute"), math("wb_002", "x = 4")]),
    ];
    expect(boardAt(buildTimeline(structuredClone(history)))).toEqual(boardAt(buildTimeline(history)));
  });
});

describe("revision notes", () => {
  it("keeps the heading and bullet layout of written lines and ignores unknown styles", () => {
    const ops = buildTimeline([
      instructor("msg_n", [
        { ...text("wb_001", "Inside an animal cell"), style: "heading" },
        { ...text("wb_002", "Nucleus: contains DNA"), style: "bullet" },
        { ...text("wb_003", "plain line"), style: null },
        { ...text("wb_004", "odd"), style: "banner" },
      ]),
    ]);
    expect(boardAt(ops).map((item) => [item.text, item.style])).toEqual([
      ["Inside an animal cell", "heading"],
      ["Nucleus: contains DNA", "bullet"],
      ["plain line", undefined],
      ["odd", undefined],
    ]);
  });
});
