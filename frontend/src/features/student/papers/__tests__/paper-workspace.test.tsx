/**
 * E01 paper workspace against a mocked API in the shapes of the papers contract. Uses a
 * `structured` paper so no PDF renderer is needed; the PDF path is covered by the live demo.
 */
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { Paper, PaperSession } from "@/lib/api/types";

import { PaperWorkspace } from "../paper-workspace";

const mocks = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PUT: vi.fn() }));
vi.mock("@/lib/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/client")>();
  return { ...actual, api: { GET: mocks.GET, POST: mocks.POST, PUT: mocks.PUT } };
});

const ok = <T,>(data: T, status = 200) =>
  Promise.resolve({ data: structuredClone(data), error: undefined, response: new Response(null, { status }) });
const fail = (status: number, code: string, message: string, details: Record<string, unknown> | null = null) =>
  Promise.resolve({ data: undefined, error: { error: { code, message, details } }, response: new Response(null, { status }) });

const STUDENT = "stu_demo_ali";
const PAPER: Paper = {
  paper_id: "paper_sle_exam_style_b",
  title: "Simultaneous Linear Equations",
  series: "Exam-style Set B",
  board_id: "board_cambridge",
  subject_id: "subj_cambridge_igcse_mathematics",
  topic_ids: ["topic_simultaneous_linear_equations"],
  format: "structured",
  status: "published",
  page_count: 2,
  question_count: 2,
  total_marks: 6,
  duration_minutes: 20,
  source: { kind: "original", attribution: "AI Education Ecosystem team", license: null, permission_reference: null },
  progress: null,
  instructions: ["Answer all questions."],
  questions: [
    {
      paper_question_id: "pq_sle_exam_style_b_01",
      number: "1",
      page: 1,
      marks: 3,
      question_id: "q_sle_002",
      topic_id: "topic_simultaneous_linear_equations",
      prompt: "Solve 3x + 2y = 12 and x + 2y = 8.",
      prompt_latex: null,
      region: null,
    },
    {
      paper_question_id: "pq_sle_exam_style_b_02",
      number: "2",
      page: 2,
      marks: 3,
      question_id: "q_sle_001",
      topic_id: "topic_simultaneous_linear_equations",
      prompt: "Solve 2x + y = 7 and x - y = 2.",
      prompt_latex: null,
      region: null,
    },
  ],
};

function session(extra: Partial<PaperSession> = {}): PaperSession {
  return {
    session_id: "psn_0123456789abcdef",
    paper_id: PAPER.paper_id,
    student_id: STUDENT,
    current_page: 1,
    zoom: 100,
    answers: [],
    saved_pages: [],
    version: 1,
    created_at: "2026-12-18T09:00:00Z",
    updated_at: "2026-12-18T09:00:00Z",
    ...extra,
  };
}

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

beforeEach(() => {
  mocks.GET.mockReset().mockImplementation((path: string) =>
    path.endsWith("/ink") ? ok({ session_id: "psn_0123456789abcdef", pages: [] }) : ok(PAPER),
  );
  mocks.POST.mockReset();
  mocks.PUT.mockReset();
});

describe("PaperWorkspace", () => {
  it("resumes on the saved page with the saved answers", async () => {
    mocks.POST.mockImplementation(() =>
      ok(
        session({
          current_page: 2,
          zoom: 150,
          answers: [{ paper_question_id: "pq_sle_exam_style_b_02", text: "x = 3, y = 1", updated_at: "2026-12-18T09:05:00Z" }],
          version: 4,
        }),
      ),
    );
    render(<PaperWorkspace paperId={PAPER.paper_id} studentId={STUDENT} />);

    expect(await screen.findByLabelText("Page 2 of the paper")).toBeTruthy();
    expect(screen.getByText("150%")).toBeTruthy();
    expect((screen.getByLabelText("Your answer to question 2") as HTMLTextAreaElement).value).toBe("x = 3, y = 1");
    expect(screen.getByText(/1 of 2 answered/)).toBeTruthy();
    expect(screen.getByText("Original paper")).toBeTruthy();
  });

  it("jumps to a question's page and saves the page with the answer", async () => {
    mocks.POST.mockImplementation(() => ok(session(), 201));
    mocks.PUT.mockImplementation((_path: string, init: { body: Record<string, unknown> }) =>
      ok(
        session({
          current_page: init.body.current_page as number,
          saved_pages: [2],
          answers: [{ paper_question_id: "pq_sle_exam_style_b_02", text: "x = 3", updated_at: "2026-12-18T09:06:00Z" }],
          version: 2,
        }),
      ),
    );
    render(<PaperWorkspace paperId={PAPER.paper_id} studentId={STUDENT} />);
    await screen.findByLabelText("Page 1 of the paper");

    fireEvent.click(screen.getByRole("button", { name: /Question 2/ }));
    expect(await screen.findByLabelText("Page 2 of the paper")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Your answer to question 2"), { target: { value: "x = 3" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save page" }));
    });

    await waitFor(() => expect(mocks.PUT).toHaveBeenCalledTimes(1));
    const body = mocks.PUT.mock.calls[0][1].body;
    expect(body).toMatchObject({
      student_id: STUDENT,
      version: 1,
      current_page: 2,
      zoom: 100,
      save_page: 2,
      answers: [{ paper_question_id: "pq_sle_exam_style_b_02", text: "x = 3" }],
    });
    expect(await screen.findByRole("button", { name: "Page saved ✓" })).toBeTruthy();
  });

  it("stops saving and offers the latest copy when another tab saved first", async () => {
    mocks.POST.mockImplementation(() => ok(session(), 201));
    mocks.PUT.mockImplementation(() =>
      fail(409, "conflict", "Saved elsewhere", { reason: "stale_version", current_version: 3 }),
    );
    render(<PaperWorkspace paperId={PAPER.paper_id} studentId={STUDENT} />);
    await screen.findByLabelText("Page 1 of the paper");

    fireEvent.change(screen.getByLabelText("Your answer to question 1"), { target: { value: "x = 2" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Save page" }));
    });
    expect(await screen.findByText(/Saved from another tab/)).toBeTruthy();

    mocks.GET.mockImplementation((path: string) =>
      path.endsWith("/ink")
        ? ok({ session_id: "psn_0123456789abcdef", pages: [] })
        : ok(session({ version: 3, current_page: 2 })),
    );
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Load latest" }));
    });
    expect(await screen.findByLabelText("Page 2 of the paper")).toBeTruthy();
    expect(screen.queryByText(/Saved from another tab/)).toBeNull();
  });

  it("explains a paper that has not been published with permission", async () => {
    mocks.GET.mockImplementation(() =>
      fail(403, "forbidden", "Not available", { reason: "paper_not_permitted", status: "draft" }),
    );
    render(<PaperWorkspace paperId="paper_board_past_paper_pending" studentId={STUDENT} />);
    expect(await screen.findByText("This paper isn't available")).toBeTruthy();
    expect(mocks.POST).not.toHaveBeenCalled();
  });
});

describe("Annotation layer", () => {
  const INK_PAGE = {
    page: 1,
    page_height: 1414,
    version: 1,
    updated_at: "2026-12-18T09:00:00Z",
    marks: [
      { mark_id: "mk_saved", kind: "pen", color: "#1f2937", width: 3, points: [[100, 100], [300, 120]], text: null, created_at: "2026-12-18T09:00:00Z" },
      { mark_id: "mk_note", kind: "text", color: "#2563eb", width: 1, points: [[400, 300]], text: "check sign", created_at: "2026-12-18T09:00:00Z" },
    ],
  };

  it("shows saved marks after reload, and undo/redo/clear save the page", async () => {
    mocks.GET.mockImplementation((path: string) =>
      path.endsWith("/ink") ? ok({ session_id: "psn_0123456789abcdef", pages: [INK_PAGE] }) : ok(PAPER),
    );
    mocks.POST.mockImplementation(() => ok(session(), 201));
    mocks.PUT.mockImplementation((path: string, init: { body: Record<string, unknown> }) =>
      path.includes("/ink/")
        ? ok({ ...INK_PAGE, marks: init.body.marks, version: ((init.body.version as number) ?? 0) + 1 })
        : ok(session()),
    );
    const { container } = render(<PaperWorkspace paperId={PAPER.paper_id} studentId={STUDENT} />);
    await screen.findByLabelText("Your marks on page 1");
    await waitFor(() => expect(container.querySelectorAll("svg[aria-label='Your marks on page 1'] path")).toHaveLength(1));
    expect(screen.getByText("check sign")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Clear page" }));
    expect(screen.queryByText("check sign")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(screen.getByText("check sign")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Redo" }));
    expect(screen.queryByText("check sign")).toBeNull();

    await waitFor(() => expect(mocks.PUT.mock.calls.some(([p]) => String(p).includes("/ink/"))).toBe(true), { timeout: 3000 });
    const [, init] = mocks.PUT.mock.calls.find(([p]) => String(p).includes("/ink/"))!;
    expect(init.params.path).toEqual({ session_id: "psn_0123456789abcdef", page: 1 });
    expect(init.body).toMatchObject({ student_id: STUDENT, version: 1, marks: [] });
  });

  it("hides a layer without deleting it", async () => {
    mocks.GET.mockImplementation((path: string) =>
      path.endsWith("/ink") ? ok({ session_id: "psn_0123456789abcdef", pages: [INK_PAGE] }) : ok(PAPER),
    );
    mocks.POST.mockImplementation(() => ok(session(), 201));
    render(<PaperWorkspace paperId={PAPER.paper_id} studentId={STUDENT} />);
    expect(await screen.findByText("check sign")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Notes"));
    expect(screen.queryByText("check sign")).toBeNull();
    expect(mocks.PUT).not.toHaveBeenCalled();
  });
});
