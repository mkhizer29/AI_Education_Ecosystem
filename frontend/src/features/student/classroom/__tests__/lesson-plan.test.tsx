import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { LessonPlan } from "@/lib/api/types";

import { LessonPlanButton } from "../lesson-plan";

const mocks = vi.hoisted(() => ({ GET: vi.fn() }));
vi.mock("@/lib/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/client")>();
  return { ...actual, api: { GET: mocks.GET } };
});

const PLAN: LessonPlan = {
  objectives: [
    { objective_id: "obj_cell_identify", description: "Identify the parts of an animal cell.", focus: false },
    { objective_id: "obj_cell_relate", description: "Relate mitochondria to energy needs.", focus: true },
  ],
  source: "authored",
  fallback_reason: null,
  resume_at: "Part 1 of 2, Inside an animal cell: your answer to “Which organelle helps?”",
  steps: [
    { kind: "intro", unit_id: null, title: "Welcome and today's plan", goal: null, status: "done", phases: [] },
    {
      kind: "concept",
      unit_id: "unit_cell_a",
      title: "Inside an animal cell",
      goal: "Label the parts.",
      status: "current",
      phases: [
        { phase: "explain", status: "done" },
        { phase: "demonstrate", status: "done" },
        { phase: "check", status: "current" },
      ],
    },
    { kind: "recap", unit_id: null, title: "Recap", goal: null, status: "upcoming", phases: [] },
  ],
};
const ok = <T,>(data: T) => Promise.resolve({ data, error: undefined, response: new Response(null, { status: 200 }) });
const fail = () => Promise.resolve({ data: undefined, error: { error: { code: "service_unavailable", message: "x", details: {} } }, response: new Response(null, { status: 503 }) });

describe("lesson plan", () => {
  beforeEach(() => mocks.GET.mockReset());

  it("shows the objectives, the focus, every part's steps and where the lesson carries on", async () => {
    mocks.GET.mockImplementation(() => ok({ plan: PLAN }));
    render(<LessonPlanButton sessionId="ses_0123456789abcdef" version={1} initial={null} />);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Lesson plan" })));
    const dialog = screen.getByRole("dialog", { name: "Lesson plan" });
    expect(within(dialog).getByTestId("plan-resume").textContent).toMatch(/Part 1 of 2/);
    expect(within(dialog).getByText("Today's focus").closest("li")?.textContent).toMatch(/Relate mitochondria/);
    const current = dialog.querySelector('[aria-current="step"]');
    expect(current?.textContent).toMatch(/Inside an animal cell.*Explain ✓.*Example ✓.*Check ●/);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("refreshes as the lesson moves on, and keeps the last plan if a refresh fails", async () => {
    mocks.GET.mockImplementation(() => ok({ plan: PLAN }));
    const { rerender } = render(<LessonPlanButton sessionId="ses_0123456789abcdef" version={1} initial={PLAN} />);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Lesson plan" })));
    mocks.GET.mockImplementation(fail);
    await act(async () => rerender(<LessonPlanButton sessionId="ses_0123456789abcdef" version={2} initial={PLAN} />));
    expect(mocks.GET).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId("plan-resume")).toBeTruthy();
    expect(screen.getByText(/couldn't be refreshed/)).toBeTruthy();
  });

  it("says why a lesson was built from the curriculum", async () => {
    mocks.GET.mockImplementation(() => ok({ plan: { ...PLAN, source: "curriculum", fallback_reason: "no language model is configured" } }));
    render(<LessonPlanButton sessionId="ses_0123456789abcdef" version={1} initial={null} />);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Lesson plan" })));
    expect(screen.getByText("Built from the curriculum because no language model is configured.")).toBeTruthy();
  });
});
