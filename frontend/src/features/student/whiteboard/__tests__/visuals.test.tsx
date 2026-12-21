import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ChatMessage } from "@/lib/api/types";

import { boardAt, buildTimeline } from "../board-model";
import { GraphLab } from "../graph-lab";
import { compileExpression, tryCompile } from "../visuals/expression";
import { niceStep, sampleCurve } from "../visuals/graph";
import { parseVisual, VisualRenderer } from "../visuals/registry";

const at = (src: string, x: number, p: Record<string, number> = {}) => compileExpression(src).evaluate(x, p);

describe("expression parser (safe: builds a tree, never runs code)", () => {
  it("handles precedence, powers and unary minus", () => {
    expect(at("x^2 - 4", 3)).toBe(5);
    expect(at("2 + 3 * 4", 0)).toBe(14);
    expect(at("-x^2", 3)).toBe(-9);
    expect(at("2^3^2", 0)).toBe(512); // right-associative
    expect(at("(x + 1)(x - 1)", 3)).toBe(8);
  });

  it("supports implicit multiplication and parameters", () => {
    const e = compileExpression("a x^2 + b x");
    expect(e.parameters).toEqual(["a", "b"]);
    expect(e.evaluate(2, { a: 1, b: 3 })).toBe(10);
    expect(at("2x", 4)).toBe(8);
    expect(at("3(x+1)", 1)).toBe(6);
    expect(at("2sin(0)", 0)).toBe(0);
  });

  it("supports functions, constants, |abs| and a leading y =", () => {
    expect(at("sqrt(x)", 9)).toBe(3);
    expect(at("|x|", -4)).toBe(4);
    expect(at("y = 2pi", 0)).toBeCloseTo(2 * Math.PI);
    expect(at("f(x) = e^0", 0)).toBe(1);
    expect(at("x² − 1", 2)).toBe(3); // unicode squared and minus
  });

  it("gives NaN (no crash) outside a function's domain", () => {
    expect(Number.isNaN(at("sqrt(x)", -1))).toBe(true);
    expect(Number.isFinite(at("1/x", 0))).toBe(false);
  });

  it.each([
    ["", /Type an expression/],
    ["x +", /ends too early/],
    ["(x + 1", /Missing \)/],
    ["sin x", /brackets/],
    ["y + 2", /right-hand side/],
    ["alert(1)", /Unknown name|Unexpected/],
    ["constructor", /Unknown name|Unexpected/],
    ["x; fetch()", /Unexpected/],
    ["x".repeat(201), /too long/],
    ["toString(x)", /Unknown name/],
    ["__proto__", /Unknown name|Unexpected/],
  ])("rejects %j with a friendly message", (src, message) => {
    const r = tryCompile(src);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatch(message);
  });
});

describe("graph sampling", () => {
  it("breaks the curve at an asymptote instead of drawing a vertical line", () => {
    const segments = sampleCurve((x) => 1 / x, [-10, 10], [-10, 10]);
    expect(segments.length).toBeGreaterThanOrEqual(2);
    for (const seg of segments) expect(seg.every(([x]) => x < 0) || seg.every(([x]) => x > 0)).toBe(true);
  });

  it("skips undefined regions (sqrt of a negative)", () => {
    const segments = sampleCurve(Math.sqrt, [-10, 10], [-10, 10]);
    expect(segments).toHaveLength(1);
    expect(segments[0][0][0]).toBeGreaterThanOrEqual(0);
  });

  it("chooses tidy grid steps", () => {
    expect(niceStep(20)).toBe(2);
    expect(niceStep(10)).toBe(1);
    expect(niceStep(40)).toBe(5);
  });
});

describe("visual registry (proposed contract extension)", () => {
  it("validates plot_function and clamps unsafe values", () => {
    const spec = parseVisual({
      type: "plot_function",
      action_id: "wb_004",
      functions: [{ expression: "a x^2 - 4" }, { expression: "alert(1)" }],
      parameters: [{ name: "a", value: 99, min: -3, max: 3 }, { name: "constructor" }],
      x_range: [5, -5],
      animate: { parameter: "a" },
    });
    expect(spec?.type).toBe("plot_function");
    if (spec?.type !== "plot_function") return;
    expect(spec.functions.map((f) => f.expression)).toEqual(["a x^2 - 4"]); // bad one dropped
    expect(spec.parameters).toEqual([{ name: "a", value: 3, min: -3, max: 3 }]);
    expect(spec.x_range).toEqual([-10, 10]); // invalid range -> default
    expect(spec.animate).toBe("a");
  });

  it("rejects visuals with nothing drawable, and unknown types", () => {
    expect(parseVisual({ type: "plot_function", functions: [{ expression: "((" }] })).toBeNull();
    expect(parseVisual({ type: "draw_geometry", points: [] })).toBeNull();
    expect(parseVisual({ type: "run_js", code: "alert(1)" })).toBeNull();
  });

  it("renders a right-angled triangle from draw_geometry", () => {
    const spec = parseVisual({
      type: "draw_geometry",
      title: "Right-angled triangle",
      points: [
        { id: "A", x: 1, y: 1, label: "A" },
        { id: "B", x: 8, y: 1, label: "B" },
        { id: "C", x: 1, y: 7, label: "C" },
        { id: "Z", x: 50, y: 1 }, // outside the box: dropped
      ],
      segments: [{ from: "A", to: "B", label: "a" }, { from: "B", to: "Z" }],
      polygons: [{ points: ["A", "B", "C"] }],
      right_angles: [{ vertex: "A", a: "B", b: "C" }],
    });
    expect(spec).not.toBeNull();
    render(<VisualRenderer spec={spec!} />);
    const svg = screen.getByTestId("geometry");
    expect(svg.querySelectorAll("polygon")).toHaveLength(1);
    expect(svg.querySelectorAll("line")).toHaveLength(1); // B–Z dropped
    expect(svg.querySelectorAll("polyline")).toHaveLength(1); // right-angle marker
    expect(screen.getByRole("img", { name: "Right-angled triangle" })).toBeTruthy();
  });

  it("board model renders visual actions in order with message-scoped keys", () => {
    const message = {
      message_id: "msg_a",
      session_id: "ses_0123456789abcdef",
      role: "instructor",
      text: "",
      input_mode: null,
      speech_text: "",
      created_at: "2026-11-18T09:00:00Z",
      whiteboard_actions: [
        { type: "write_text", action_id: "wb_001", text: "Here is the graph" },
        { type: "plot_function", action_id: "wb_002", functions: [{ expression: "x^2 - 4" }] },
        { type: "highlight", action_id: "wb_003", target_action_id: "wb_002", color: "blue" },
      ],
    } as unknown as ChatMessage;
    const items = boardAt(buildTimeline([message]));
    expect(items.map((i) => i.kind)).toEqual(["text", "visual"]);
    expect(items[1].key).toBe("msg_a:wb_002");
    expect(items[1].highlight?.color).toBe("blue");
  });
});

describe("Graph view", () => {
  afterEach(() => vi.unstubAllGlobals());

  const curves = () => document.querySelectorAll("[data-curve]");

  it("plots what the student types and explains mistakes", () => {
    render(<GraphLab />);
    expect(curves().length).toBeGreaterThan(0); // default y = x^2 - 4
    fireEvent.change(screen.getByLabelText("Function 1"), { target: { value: "x +" } });
    expect(screen.getAllByText(/ends too early/).length).toBeGreaterThan(0);
    fireEvent.change(screen.getByLabelText("Function 1"), { target: { value: "2x + 1" } });
    expect(screen.queryAllByText(/ends too early/)).toHaveLength(0);
  });

  it("parameters get sliders that change the curve", () => {
    render(<GraphLab />);
    fireEvent.click(screen.getByRole("button", { name: "Change a in ax²" }));
    const slider = screen.getByLabelText("Parameter a") as HTMLInputElement;
    const before = curves()[0].getAttribute("d");
    fireEvent.change(slider, { target: { value: "3" } });
    expect(screen.getByText("a = 3.0")).toBeTruthy();
    expect(curves()[0].getAttribute("d")).not.toBe(before);
  });

  it("animates a parameter and stops on request", () => {
    const frames: FrameRequestCallback[] = [];
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => frames.push(cb));
    vi.stubGlobal("cancelAnimationFrame", vi.fn());
    render(<GraphLab />);
    fireEvent.click(screen.getByRole("button", { name: "Change a in ax²" }));
    fireEvent.click(screen.getByRole("button", { name: "Animate a" }));
    act(() => frames.shift()!(performance.now() + 1000)); // quarter of the way through a sweep
    expect(screen.getByText(/^a = /).textContent).not.toBe("a = 1.0");
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(screen.getByRole("button", { name: "Animate a" })).toBeTruthy();
  });

  it("animation is off when the device prefers reduced motion", () => {
    vi.stubGlobal("matchMedia", (q: string) => ({
      matches: q.includes("reduce"),
      media: q,
      addEventListener() {},
      removeEventListener() {},
    }));
    render(<GraphLab />);
    fireEvent.click(screen.getByRole("button", { name: "Change a in ax²" }));
    expect((screen.getByRole("button", { name: "Animate a" }) as HTMLButtonElement).disabled).toBe(true);
  });
});
