/**
 * TeachingBoard: AI board rendering + student annotation tools + session-scoped storage.
 * Pointer input is simulated (jsdom); real touch/stylus still needs a manual device check.
 */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ChatMessage, Lesson } from "@/lib/api/types";

import { TeachingBoard } from "../../classroom/teaching-board";
import { buildTimeline } from "../board-model";

const LESSON: Lesson = {
  lesson_id: "lesson_sle_elimination_intro",
  topic_id: "topic_simultaneous_linear_equations",
  title: "Solving simultaneous equations by elimination",
  objective_ids: [],
  concept_ids: [],
  summary: "Add or subtract the equations so one unknown disappears.",
  worked_examples: [
    {
      title: "Adding to eliminate y",
      problem: "Solve x + y = 10 and x - y = 4.",
      problem_latex: "x + y = 10,\\quad x - y = 4",
      steps: [{ index: 0, expression: "2*x = 14", latex: "2x = 14", explanation: "Add the equations." }],
    },
  ],
};

function reply(id: string, actions: unknown[]): ChatMessage {
  return {
    message_id: id,
    session_id: "ses_0123456789abcdef",
    role: "instructor",
    text: "...",
    input_mode: null,
    speech_text: "...",
    whiteboard_actions: actions as ChatMessage["whiteboard_actions"],
    created_at: "2026-11-18T09:00:00Z",
  };
}

const FIRST = reply("msg_a", [
  { type: "write_math", action_id: "wb_001", latex: "\\frac{x}{2} + y = 10", label: "Equation 1" },
  { type: "write_text", action_id: "wb_002", text: "Notice the y terms." },
  { type: "highlight", action_id: "wb_003", target_action_id: "wb_001", color: "green", note: "y here" },
]);
const SECOND = reply("msg_b", [
  { type: "write_math", action_id: "wb_001", latex: "3x = 12" },
  { type: "write_math", action_id: "wb_002", latex: "x = 4" },
]);

let rect = { width: 500, height: 300 };
beforeEach(() => {
  rect = { width: 500, height: 300 };
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    () => ({ left: 0, top: 0, x: 0, y: 0, right: rect.width, bottom: rect.height, ...rect, toJSON() {} }) as DOMRect,
  );
});
afterEach(() => vi.restoreAllMocks());

function board(messages: ChatMessage[], props: Partial<Parameters<typeof TeachingBoard>[0]> = {}) {
  return (
    <TeachingBoard
      lesson={LESSON}
      timeline={buildTimeline(messages)}
      studentId="stu_demo_ali"
      sessionId="ses_0123456789abcdef"
      sessionActive
      {...props}
    />
  );
}

const rows = () => document.querySelectorAll("[data-key]");
const layer = () => screen.getByTestId("annotation-layer");
const paths = () => Array.from(layer().querySelectorAll("path"));

function draw(points: [number, number][], pointerId = 1) {
  const el = layer();
  const [first, ...rest] = points;
  fireEvent.pointerDown(el, { pointerId, clientX: first[0], clientY: first[1], button: 0, pointerType: "mouse" });
  for (const [x, y] of rest) fireEvent.pointerMove(el, { pointerId, clientX: x, clientY: y, pointerType: "mouse" });
  fireEvent.pointerUp(el, { pointerId, clientX: rest.at(-1)?.[0] ?? first[0], clientY: rest.at(-1)?.[1] ?? first[1], pointerType: "mouse" });
}

const tool = (name: RegExp) => fireEvent.click(screen.getByRole("button", { name }));

describe("AI whiteboard", () => {
  it("shows the curriculum example when there is no AI working (works without an AI key)", () => {
    render(board([], { sessionActive: false, sessionId: null }));
    expect(screen.getByRole("tab", { name: "Worked example" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByText(/Worked example · Adding to eliminate y/)).toBeTruthy();
  });

  it("renders a restored session in full, with KaTeX maths and the highlight on its target", () => {
    render(board([FIRST]));
    expect(screen.getByRole("tab", { name: "Live board" }).getAttribute("aria-selected")).toBe("true");
    expect(rows()).toHaveLength(2);
    const eq = rows()[0];
    expect(eq.querySelector(".katex")).not.toBeNull();
    // The visible maths is rendered; the LaTeX source only exists in KaTeX's hidden MathML.
    expect(eq.querySelector(".katex-html")?.textContent).not.toContain("\\frac");
    expect(eq.getAttribute("data-highlight")).toBe("green");
    expect(within(eq as HTMLElement).getByText("y here")).toBeTruthy();
    expect(screen.getByText("Notice the y terms.")).toBeTruthy();
    expect(screen.getByText("Step 3 of 3")).toBeTruthy();
  });

  it("a restored history arriving after mount is shown in full", () => {
    const { rerender } = render(board([]));
    rerender(board([FIRST, SECOND]));
    expect(rows()).toHaveLength(4);
  });

  it("a new reply adds to the same board one step at a time, without duplicating", () => {
    const { rerender } = render(board([FIRST]));
    rerender(board([FIRST, SECOND], { stepNewReplies: true }));
    expect(rows()).toHaveLength(3); // first new step revealed
    expect(screen.getByText("Step 4 of 5")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Next step" }));
    expect(rows()).toHaveLength(4);
    expect([...rows()].map((r) => r.getAttribute("data-key"))).toEqual([
      "msg_a:wb_001",
      "msg_a:wb_002",
      "msg_b:wb_001",
      "msg_b:wb_002",
    ]);
    // same action ID in the second reply is NOT highlighted by the first reply's highlight
    expect(rows()[2].getAttribute("data-highlight")).toBeNull();
    rerender(board([FIRST, SECOND], { stepNewReplies: true })); // same history: nothing added
    expect(rows()).toHaveLength(4);
  });

  it("previous / show all step through the working", () => {
    const { rerender } = render(board([]));
    rerender(board([FIRST], { stepNewReplies: true }));
    expect(screen.getByRole("tab", { name: "Live board" }).getAttribute("aria-selected")).toBe("true");
    expect(rows()).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(rows()).toHaveLength(2);
    expect(rows()[0].getAttribute("data-highlight")).toBe("green");
    fireEvent.click(screen.getByRole("button", { name: "Previous step" }));
    expect(rows()[0].getAttribute("data-highlight")).toBeNull();
  });

  it("a clear action empties the AI board but keeps the student's notes", () => {
    const { rerender } = render(board([FIRST]));
    tool(/^Pen$/);
    draw([[10, 10], [60, 60]]);
    rerender(board([FIRST, reply("msg_c", [{ type: "clear", action_id: "wb_001" }])]));
    expect(rows()).toHaveLength(0);
    expect(screen.getByText(/cleared the board/)).toBeTruthy();
    expect(paths()).toHaveLength(1);
  });

  it("ignores malformed actions safely", () => {
    render(board([reply("msg_x", [{ type: "write_math", action_id: "wb_001", latex: "\\frac{1}{" }, { type: "explode" }])]));
    expect(rows()).toHaveLength(1); // invalid LaTeX still renders (KaTeX error text), page intact
  });
});

describe("student annotations", () => {
  it("read mode doesn't capture the pointer, so text stays selectable", () => {
    render(board([FIRST]));
    expect(layer().getAttribute("class")).toContain("pointer-events-none");
    draw([[10, 10], [50, 50]]);
    expect(paths()).toHaveLength(0);
  });

  it("pen draws a solid stroke in board units; highlighter is translucent", () => {
    render(board([FIRST]));
    tool(/^Pen$/);
    expect(layer().getAttribute("class")).toContain("touch-none");
    draw([[50, 50], [250, 50]]); // board is 500px wide -> board units are x2
    tool(/^Highlighter$/);
    draw([[50, 100], [250, 100]]);
    const [pen, marker] = paths();
    expect(pen.getAttribute("data-tool")).toBe("pen");
    expect(pen.getAttribute("stroke-opacity")).toBe("1");
    expect(pen.getAttribute("d")).toBe("M100 100L500 100");
    expect(marker.getAttribute("data-tool")).toBe("highlighter");
    expect(Number(marker.getAttribute("stroke-opacity"))).toBeLessThan(1);
  });

  it("strokes keep their board coordinates when the board is resized", () => {
    const { rerender } = render(board([FIRST]));
    tool(/^Pen$/);
    draw([[50, 50], [250, 50]]);
    const before = paths()[0].getAttribute("d");
    rect = { width: 1000, height: 600 };
    rerender(board([FIRST]));
    expect(paths()[0].getAttribute("d")).toBe(before);
  });

  it("the eraser removes the student's stroke, undo brings it back, AI content untouched", () => {
    render(board([FIRST]));
    tool(/^Pen$/);
    draw([[50, 50], [250, 50]]);
    draw([[50, 200], [250, 200]]);
    tool(/^Eraser/);
    draw([[150, 50]]);
    expect(paths()).toHaveLength(1);
    expect(rows()).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Undo my last mark" }));
    expect(paths()).toHaveLength(2);
  });

  it("undo removes the latest stroke", () => {
    render(board([FIRST]));
    tool(/^Pen$/);
    draw([[10, 10], [40, 40]]);
    draw([[100, 100], [140, 140]]);
    fireEvent.click(screen.getByRole("button", { name: "Undo my last mark" }));
    expect(paths()).toHaveLength(1);
  });

  it("clearing notes needs a second tap and never removes AI content", () => {
    render(board([FIRST]));
    tool(/^Pen$/);
    draw([[10, 10], [40, 40]]);
    fireEvent.click(screen.getByRole("button", { name: "Clear my notes" }));
    expect(paths()).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Tap again to clear" }));
    expect(paths()).toHaveLength(0);
    expect(rows()).toHaveLength(2);
  });

  it("a cancelled touch stroke keeps what was drawn; a cancelled tap is dropped", () => {
    render(board([FIRST]));
    tool(/^Pen$/);
    const el = layer();
    fireEvent.pointerDown(el, { pointerId: 7, clientX: 10, clientY: 10, pointerType: "touch" });
    fireEvent.pointerCancel(el, { pointerId: 7, pointerType: "touch" });
    expect(paths()).toHaveLength(0);
    fireEvent.pointerDown(el, { pointerId: 8, clientX: 10, clientY: 10, pointerType: "touch" });
    fireEvent.pointerMove(el, { pointerId: 8, clientX: 80, clientY: 80, pointerType: "touch" });
    fireEvent.pointerCancel(el, { pointerId: 8, pointerType: "touch" });
    expect(paths()).toHaveLength(1);
  });
});

describe("annotation storage", () => {
  it("notes survive re-mounting (refresh / tab switch) for the same session", () => {
    const first = render(board([FIRST]));
    tool(/^Pen$/);
    draw([[10, 10], [40, 40]]);
    first.unmount();
    render(board([FIRST]));
    expect(paths()).toHaveLength(1);
  });

  it("switching board views keeps each view's notes separate", () => {
    render(board([FIRST]));
    tool(/^Pen$/);
    draw([[10, 10], [40, 40]]);
    fireEvent.click(screen.getByRole("tab", { name: "Worked example" }));
    expect(paths()).toHaveLength(0);
    draw([[20, 20], [60, 60]]);
    draw([[30, 30], [90, 90]]);
    fireEvent.click(screen.getByRole("tab", { name: "Live board" }));
    expect(paths()).toHaveLength(1);
  });

  it("a new instructor session starts with a clean live board", () => {
    const { rerender } = render(board([FIRST]));
    tool(/^Pen$/);
    draw([[10, 10], [40, 40]]);
    act(() => rerender(board([], { sessionId: "ses_fedcba9876543210" })));
    fireEvent.click(screen.getByRole("tab", { name: "Live board" }));
    expect(paths()).toHaveLength(0);
  });

  it("different lessons never share notes", () => {
    const first = render(board([FIRST]));
    tool(/^Pen$/);
    draw([[10, 10], [40, 40]]);
    first.unmount();
    render(board([FIRST], { lesson: { ...LESSON, lesson_id: "lesson_other" } }));
    expect(paths()).toHaveLength(0);
  });
});

describe("asking about the board (FYP-25)", () => {
  // Two rows on a 500px-wide board: the maths line on top, the note under it.
  const ROWS: Record<string, [number, number, number, number]> = {
    "msg_a:wb_001": [20, 20, 300, 50],
    "msg_a:wb_002": [20, 70, 300, 95],
  };
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      const r = ROWS[this.dataset?.key ?? ""];
      const [left, top, right, bottom] = r ?? [0, 0, 500, 300];
      return { left, top, right, bottom, x: left, y: top, width: right - left, height: bottom - top, toJSON() {} } as DOMRect;
    });
  });
  const ring = (cx: number, cy: number, rx: number, ry: number): [number, number][] =>
    Array.from({ length: 25 }, (_, i) => [cx + rx * Math.cos((2 * Math.PI * i) / 24), cy + ry * Math.sin((2 * Math.PI * i) / 24)]);

  it("a circle round one line asks about that line, pausing the tutor while you choose", () => {
    const onAsk = vi.fn();
    const onMarkStart = vi.fn();
    const onMarkEnd = vi.fn();
    render(board([FIRST], { onAsk, onMarkStart, onMarkEnd }));
    tool(/^Pen$/);
    draw(ring(160, 82, 150, 18));
    const card = screen.getByRole("dialog", { name: "Ask about the board" });
    expect(within(card).getByTestId("ask-target").textContent).toBe("Notice the y terms.");
    expect(onMarkStart).toHaveBeenCalledTimes(1);
    fireEvent.click(within(card).getByRole("button", { name: "Why?" }));
    expect(onAsk).toHaveBeenCalledWith("Why?", {
      message_id: "msg_a",
      action_id: "wb_002",
      gesture: "circle",
      confidence: expect.any(Number),
    });
    expect(onAsk.mock.calls[0][1].confidence).toBeGreaterThanOrEqual(0.6);
    expect(onMarkEnd).toHaveBeenCalledWith(true);
    expect(screen.queryByRole("dialog", { name: "Ask about the board" })).toBeNull();
    expect(paths()).toHaveLength(0); // the circle was a pointer, not a note: it goes once used
  });

  it("a circle round two lines is not guessed: the student taps the one they mean", () => {
    const onAsk = vi.fn();
    render(board([FIRST], { onAsk }));
    tool(/^Pen$/);
    draw(ring(160, 57, 160, 45));
    expect(screen.getByRole("status").textContent).toMatch(/not sure which line you marked/);
    fireEvent.click(screen.getByRole("button", { name: "Ask about: Notice the y terms." }));
    expect(screen.getByTestId("ask-target").textContent).toBe("Notice the y terms.");
    fireEvent.click(screen.getByRole("button", { name: "Explain this" }));
    expect(onAsk).toHaveBeenCalledWith("Explain this", { message_id: "msg_a", action_id: "wb_002", gesture: "tap", confidence: 1 });
  });

  it("a plain note or doodle asks nothing, and stays", () => {
    render(board([FIRST], { onAsk: vi.fn() }));
    tool(/^Pen$/);
    draw([[400, 200], [430, 260], [410, 280], [460, 220]]);
    expect(screen.queryByRole("dialog", { name: "Ask about the board" })).toBeNull();
    expect(paths()).toHaveLength(1);
  });

  it("can ask by tapping a line, and cancelling lets the tutor carry on", () => {
    const onMarkEnd = vi.fn();
    render(board([FIRST], { onAsk: vi.fn(), onMarkStart: vi.fn(), onMarkEnd }));
    fireEvent.click(screen.getByRole("button", { name: "Ask about the board" }));
    expect(screen.getAllByRole("button", { name: /Ask about: / })).toHaveLength(2); // every line can be tapped
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onMarkEnd).toHaveBeenCalledWith(false);
    expect(screen.queryByRole("button", { name: /Ask about: / })).toBeNull();
  });

  it("is not offered where there is no one to ask", () => {
    render(board([FIRST]));
    expect(screen.queryByRole("button", { name: "Ask about the board" })).toBeNull();
  });
});
