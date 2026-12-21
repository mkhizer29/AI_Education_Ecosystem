/**
 * E01 paper workspace against a mocked API in the shapes of the papers contract. Uses a
 * `structured` paper so no PDF renderer is needed; the PDF path is covered by the live demo.
 */
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { Paper, PaperAnalysis, PaperHint, PaperSession } from "@/lib/api/types";

import { formatClock } from "../mode-bar";
import { PaperLibrary } from "../paper-library";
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
    mode: "guided",
    attempt: 1,
    status: "in_progress",
    settings: { hints_allowed: true, instant_feedback: true },
    started_at: "2026-12-18T09:00:00Z",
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

describe("Step-aware checking", () => {
  const Q1 = "pq_sle_exam_style_b_01";
  const base: PaperAnalysis = {
    analysis_id: "pan_0000000000000001",
    session_id: "psn_0123456789abcdef",
    paper_id: PAPER.paper_id,
    student_id: STUDENT,
    paper_question_id: Q1,
    question_number: "1",
    source: "typed",
    snapshot_id: null,
    status: "analysed",
    recognized_lines: [],
    steps: [],
    first_divergence: null,
    final_answer_reached: false,
    summary: "",
    created_at: "2026-12-18T09:10:00Z",
  };
  const wrong: PaperAnalysis = {
    ...base,
    steps: [
      {
        index: 0,
        text: "2x = 20",
        location: { line: 1, page: 1, region: null },
        verdict: "incorrect",
        confidence: 1,
        recognition_confidence: null,
        feedback: "This step doesn't follow from the equations.",
        misconception: { misconception_id: "misc_sle_inconsistent_operation", label: "Inconsistent operation", confidence: 0.8 },
      },
    ],
    first_divergence: 0,
    summary: "Line 1 is where your working first goes wrong.",
  };

  function mockApi(analyses: PaperAnalysis[], next: (body: Record<string, unknown>) => PaperAnalysis) {
    mocks.GET.mockImplementation((path: string) => {
      if (path.endsWith("/ink")) return ok({ session_id: "psn_0123456789abcdef", pages: [] });
      if (path.endsWith("/analyses")) return ok({ analyses });
      return ok(PAPER);
    });
    mocks.POST.mockImplementation((path: string, init: { body: Record<string, unknown> }) =>
      path.endsWith("/analyses") ? ok(next(init.body), 201) : ok(session({ answers: [{ paper_question_id: Q1, text: "2x = 20", updated_at: "2026-12-18T09:05:00Z" }] }), 201),
    );
    mocks.PUT.mockImplementation(() => ok(session()));
  }

  it("checks typed working and points at the first wrong line", async () => {
    mockApi([], () => wrong);
    render(<PaperWorkspace paperId={PAPER.paper_id} studentId={STUDENT} />);
    const buttons = await screen.findAllByRole("button", { name: "Check my working" });
    fireEvent.click(buttons[0]);

    expect(await screen.findByText("Line 1 is where your working first goes wrong.")).toBeTruthy();
    expect(screen.getByText("Goes wrong here")).toBeTruthy();
    expect(screen.getByText("Common slip: Inconsistent operation")).toBeTruthy();
    expect(screen.getByText(/Line 1 · page 1/)).toBeTruthy();
    const call = mocks.POST.mock.calls.find(([p]) => String(p).endsWith("/analyses"))!;
    expect(call[1].body).toEqual({ student_id: STUDENT, paper_question_id: Q1, source: "typed" });
  });

  it("asks the student to confirm uncertain handwriting before marking it", async () => {
    const unsure: PaperAnalysis = {
      ...base,
      source: "handwriting",
      snapshot_id: "snap_0000000000000001",
      status: "needs_confirmation",
      summary: "I couldn't read 1 line(s) with confidence.",
      recognized_lines: [
        { line: 1, text: "2x = 4", confidence: 0.96, region: { top: 0.2, bottom: 0.24 }, origin: "handwriting", needs_confirmation: false },
        { line: 2, text: "x = 7", confidence: 0.5, region: { top: 0.26, bottom: 0.3 }, origin: "handwriting", needs_confirmation: true },
      ],
    };
    const checked: PaperAnalysis = {
      ...unsure,
      analysis_id: "pan_0000000000000002",
      status: "analysed",
      recognized_lines: [],
      summary: "No mistakes so far.",
      steps: [
        { index: 0, text: "2x = 4", location: { line: 1, page: 1, region: null }, verdict: "correct", confidence: 1, recognition_confidence: null, feedback: null, misconception: null },
        { index: 1, text: "x = 2", location: { line: 2, page: 1, region: null }, verdict: "correct", confidence: 1, recognition_confidence: null, feedback: null, misconception: null },
      ],
    };
    mockApi([unsure], () => checked);
    render(<PaperWorkspace paperId={PAPER.paper_id} studentId={STUDENT} />);

    expect(await screen.findByText("check this")).toBeTruthy();
    expect(screen.queryByText("Goes wrong here")).toBeNull();
    fireEvent.change(screen.getByLabelText("Line 2"), { target: { value: "x = 2" } });
    fireEvent.click(screen.getByRole("button", { name: "Check these lines" }));

    expect(await screen.findByText("No mistakes so far.")).toBeTruthy();
    expect(screen.getAllByText("Correct")).toHaveLength(2);
    const call = mocks.POST.mock.calls.find(([p]) => String(p).endsWith("/analyses"))!;
    expect(call[1].body).toEqual({
      student_id: STUDENT,
      paper_question_id: Q1,
      source: "handwriting",
      snapshot_id: "snap_0000000000000001",
      confirmed_lines: [
        { text: "2x = 4", region: { top: 0.2, bottom: 0.24 } },
        { text: "x = 2", region: { top: 0.26, bottom: 0.3 } },
      ],
    });
  });
});

describe("Progressive hints", () => {
  const Q1 = "pq_sle_exam_style_b_01";
  const SID = "psn_0123456789abcdef";
  const hint = (level: 1 | 2 | 3, text: string, extra: Partial<PaperHint> = {}): PaperHint => ({
    hint_id: `phn_000000000000000${level}${extra.alternative ? "a" : ""}`,
    session_id: SID,
    paper_question_id: Q1,
    analysis_id: "pan_0000000000000009",
    step_index: 0,
    level,
    style: level === 1 ? "gentle" : level === 2 ? "conceptual" : "guided",
    alternative: false,
    trigger: "requested",
    text,
    misconception_id: null,
    reveals_answer: false,
    created_at: "2026-12-18T09:11:00Z",
    ...extra,
  });
  const checked: PaperAnalysis = {
    analysis_id: "pan_0000000000000009",
    session_id: SID,
    paper_id: PAPER.paper_id,
    student_id: STUDENT,
    paper_question_id: Q1,
    question_number: "1",
    source: "typed",
    snapshot_id: null,
    status: "analysed",
    recognized_lines: [],
    steps: [
      { index: 0, text: "2x = 20", location: { line: 1, page: 1, region: null }, verdict: "incorrect", confidence: 1, recognition_confidence: null, feedback: "Check your working.", misconception: null },
    ],
    first_divergence: 0,
    final_answer_reached: false,
    summary: "Line 1 is where your working first goes wrong.",
    hint: hint(1, "Line 1: Have another look at this step.", { trigger: "checkpoint" }),
    created_at: "2026-12-18T09:10:00Z",
  };

  beforeEach(() => {
    mocks.GET.mockImplementation((path: string) => {
      if (path.endsWith("/ink")) return ok({ session_id: SID, pages: [] });
      if (path.endsWith("/analyses")) return ok({ analyses: [] });
      if (path.endsWith("/hints")) return ok({ hints: [] });
      if (path.endsWith("/hint-preferences")) return ok({ session_id: SID, muted: false, snoozed_until: null });
      return ok(PAPER);
    });
    mocks.POST.mockImplementation((path: string, init: { body: Record<string, unknown> }) => {
      if (path.endsWith("/analyses")) return ok(checked, 201);
      if (path.endsWith("/hints"))
        return ok(
          init.body.alternative
            ? hint(2, "Think about the method rather than the arithmetic.", { alternative: true })
            : hint(2, "A common slip at this point: subtracted one side, added the other."),
          201,
        );
      return ok(session({ answers: [{ paper_question_id: Q1, text: "2x = 20", updated_at: "2026-12-18T09:05:00Z" }] }), 201);
    });
    mocks.PUT.mockImplementation((path: string, init: { body: Record<string, unknown> }) =>
      path.endsWith("/hint-preferences")
        ? ok({ session_id: SID, muted: Boolean(init.body.muted), snoozed_until: null })
        : ok(session()),
    );
  });

  it("offers a gentle hint at a wrong step, then the next level and another explanation", async () => {
    render(<PaperWorkspace paperId={PAPER.paper_id} studentId={STUDENT} />);
    fireEvent.click((await screen.findAllByRole("button", { name: "Check my working" }))[0]);

    expect(await screen.findByText("Line 1: Have another look at this step.")).toBeTruthy();
    expect(screen.getByText("Hint 1 · Gentle nudge")).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Another hint" }));
    expect(await screen.findByText("Hint 2 · The idea")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Explain it differently" }));
    expect(await screen.findByText("Another way")).toBeTruthy();

    const bodies = mocks.POST.mock.calls.filter(([p]) => String(p).endsWith("/hints")).map(([, init]) => init.body);
    expect(bodies).toEqual([
      { student_id: STUDENT, analysis_id: "pan_0000000000000009", alternative: false },
      { student_id: STUDENT, analysis_id: "pan_0000000000000009", alternative: true },
    ]);
  });

  it("lets the student mute checkpoint hints", async () => {
    render(<PaperWorkspace paperId={PAPER.paper_id} studentId={STUDENT} />);
    const toggle = (await screen.findByLabelText("Offer hints when I go wrong")) as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    fireEvent.click(toggle);
    await waitFor(() => expect((screen.getByLabelText("Offer hints when I go wrong") as HTMLInputElement).checked).toBe(false));
    const call = mocks.PUT.mock.calls.find(([p]) => String(p).endsWith("/hint-preferences"))!;
    expect(call[1].body).toEqual({ student_id: STUDENT, muted: true });
    expect(screen.queryByRole("button", { name: "Snooze 15 min" })).toBeNull();
  });
});

describe("Guided and timed exam modes", () => {
  const exam = (extra: Partial<PaperSession> = {}) =>
    session({
      mode: "exam",
      settings: { hints_allowed: false, instant_feedback: false },
      deadline_at: "2026-12-18T09:20:00Z",
      time_remaining_seconds: 600,
      answers: [{ paper_question_id: "pq_sle_exam_style_b_01", text: "2x = 4", updated_at: "2026-12-18T09:05:00Z" }],
      ...extra,
    });
  const submitted = exam({
    status: "submitted",
    submitted_at: "2026-12-18T09:12:00Z",
    submit_reason: "student",
    time_remaining_seconds: null,
    version: 2,
  });

  function mockExam(start: PaperSession) {
    mocks.GET.mockImplementation((path: string) => {
      if (path.endsWith("/ink")) return ok({ session_id: "psn_0123456789abcdef", pages: [] });
      if (path.endsWith("/analyses")) return ok({ analyses: [] });
      if (path.endsWith("/hints")) return ok({ hints: [] });
      if (path.endsWith("/hint-preferences")) return ok({ session_id: "psn_0123456789abcdef", muted: false, snoozed_until: null });
      return ok(PAPER);
    });
    mocks.POST.mockImplementation((path: string) => (path.endsWith("/submit") ? ok(submitted) : ok(start, 201)));
    mocks.PUT.mockImplementation(() => ok(start));
  }

  it("formats the exam clock", () => {
    expect(formatClock(1200)).toBe("20:00");
    expect(formatClock(59.2)).toBe("1:00");
    expect(formatClock(3725)).toBe("1:02:05");
    expect(formatClock(-3)).toBe("0:00");
  });

  it("runs a timed exam with no checks or hints, then opens review after submitting", async () => {
    mockExam(exam());
    render(<PaperWorkspace paperId={PAPER.paper_id} studentId={STUDENT} mode="exam" />);

    expect(await screen.findByText("Timed exam · attempt 1")).toBeTruthy();
    await waitFor(() => expect(screen.getByRole("timer").textContent).toMatch(/^(10:00|9:5\d)$/));
    expect(screen.queryByRole("button", { name: "Check my working" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Send my working" })).toBeNull();
    expect(screen.queryByLabelText("Offer hints when I go wrong")).toBeNull();
    const start = mocks.POST.mock.calls.find(([p]) => String(p).endsWith("/sessions"))!;
    expect(start[1].body).toEqual({ student_id: STUDENT, mode: "exam", new_attempt: false });

    fireEvent.click(screen.getByRole("button", { name: "Submit exam" }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, submit" }));
    expect(await screen.findByText(/^Submitted at/)).toBeTruthy();
    expect((screen.getByLabelText("Your answer to question 1") as HTMLTextAreaElement).readOnly).toBe(true);
    expect(screen.getAllByRole("button", { name: "Check my working" }).length).toBeGreaterThan(0);
    expect(screen.queryByRole("toolbar", { name: "Annotation tools" })).toBeNull();
    expect(screen.getByRole("button", { name: "Start a new exam attempt" })).toBeTruthy();
  });

  it("hands the exam in by itself when the clock reaches zero", async () => {
    mockExam(exam({ time_remaining_seconds: 0 }));
    render(<PaperWorkspace paperId={PAPER.paper_id} studentId={STUDENT} mode="exam" />);
    await waitFor(() => expect(mocks.POST.mock.calls.some(([p]) => String(p).endsWith("/submit"))).toBe(true));
    expect(await screen.findByText(/^Submitted at/)).toBeTruthy();
  });

  it("lets guided practice turn checking off", async () => {
    mockExam(session());
    mocks.PUT.mockImplementation((path: string, init: { body: Record<string, unknown> }) =>
      path.endsWith("/settings") ? ok(session({ settings: init.body.settings as PaperSession["settings"] })) : ok(session()),
    );
    render(<PaperWorkspace paperId={PAPER.paper_id} studentId={STUDENT} />);
    expect(await screen.findByText("Guided practice")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Check my working" }).length).toBe(2);
    fireEvent.click(screen.getByLabelText("Check as I go"));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Check my working" })).toBeNull());
    const call = mocks.PUT.mock.calls.find(([p]) => String(p).endsWith("/settings"))!;
    expect(call[1].body).toEqual({ student_id: STUDENT, settings: { hints_allowed: true, instant_feedback: false } });
  });
});

describe("Marking and worked review", () => {
  const submittedExam = session({
    mode: "exam",
    status: "submitted",
    submitted_at: "2026-12-18T09:12:00Z",
    submit_reason: "student",
    settings: { hints_allowed: false, instant_feedback: false },
    answers: [{ paper_question_id: "pq_sle_exam_style_b_01", text: "2x = 4\nx = 2", updated_at: "2026-12-18T09:05:00Z" }],
  });
  const marking = {
    marking_id: "pmk_0123456789abcdef",
    session_id: submittedExam.session_id,
    paper_id: PAPER.paper_id,
    student_id: STUDENT,
    mode: "exam",
    attempt: 1,
    total_awarded: 2,
    total_marked: 3,
    max_marks: 7,
    needs_review_count: 1,
    created_at: "2026-12-18T09:13:00Z",
    questions: [
      {
        paper_question_id: "pq_sle_exam_style_b_01",
        question_number: "1",
        max_marks: 3,
        status: "marked",
        awarded: 2,
        provisional: null,
        review_reason: null,
        source: "typed",
        points: [
          { code: "M1", category: "M", description: "Eliminate one unknown", awarded: true, step_index: 0, note: null },
          { code: "A1", category: "A", description: "Correct value: x = 2", awarded: true, step_index: 1, note: null },
          { code: "A1", category: "A", description: "Correct value: y = 3", awarded: false, step_index: null, note: "The value isn't stated." },
        ],
        steps: [
          { index: 0, text: "2x = 4", verdict: "correct", earned: ["M1"], feedback: null },
          { index: 1, text: "x = 2", verdict: "correct", earned: ["A1"], feedback: null },
        ],
        worked_solution: [{ expression: "2x = 4", latex: null, explanation: "Subtract the second equation from the first." }],
      },
      {
        paper_question_id: "pq_sle_exam_style_b_02",
        question_number: "2",
        max_marks: 4,
        status: "needs_review",
        awarded: null,
        provisional: 1,
        review_reason: "Line 1 ('multiply by 3') couldn't be checked, so a teacher should confirm the mark.",
        source: "typed",
        points: [],
        steps: [],
        worked_solution: [],
      },
    ],
  };

  it("marks a submitted attempt and shows marks per step with the worked solution", async () => {
    mocks.GET.mockImplementation((path: string) => {
      if (path.endsWith("/ink")) return ok({ session_id: submittedExam.session_id, pages: [] });
      if (path.endsWith("/analyses")) return ok({ analyses: [] });
      if (path.endsWith("/hints")) return ok({ hints: [] });
      if (path.endsWith("/hint-preferences")) return ok({ session_id: submittedExam.session_id, muted: false, snoozed_until: null });
      if (path.endsWith("/marking")) return fail(404, "not_found", "Not marked yet");
      return ok(PAPER);
    });
    mocks.POST.mockImplementation((path: string) => (path.endsWith("/marking") ? ok(marking, 201) : ok(submittedExam)));
    render(<PaperWorkspace paperId={PAPER.paper_id} studentId={STUDENT} mode="exam" />);

    fireEvent.click(await screen.findByRole("button", { name: "Mark my attempt" }));
    expect(await screen.findByText("Score: 2 / 3")).toBeTruthy();
    expect(screen.getByText("1 question needs a teacher to confirm its mark.")).toBeTruthy();
    const q1 = screen.getByRole("region", { name: "Marking for question 1" });
    expect(q1.textContent).toContain("2 / 3");
    expect(q1.textContent).toContain("The value isn't stated.");
    fireEvent.click(screen.getByRole("button", { name: "Show worked solution" }));
    expect(screen.getByText("Subtract the second equation from the first.")).toBeTruthy();
    const q2 = screen.getByRole("region", { name: "Marking for question 2" });
    expect(q2.textContent).toContain("1 / 4 (provisional)");
    expect(q2.textContent).toContain("Needs a teacher");
  });
});

describe("Teacher-assigned papers", () => {
  function mockAssigned(start: PaperSession) {
    mocks.GET.mockImplementation((path: string) => {
      if (path.endsWith("/ink")) return ok({ session_id: start.session_id, pages: [] });
      if (path.endsWith("/analyses")) return ok({ analyses: [] });
      if (path.endsWith("/hints")) return ok({ hints: [] });
      if (path.endsWith("/hint-preferences")) return ok({ session_id: start.session_id, muted: false, snoozed_until: null });
      if (path.endsWith("/marking")) return fail(404, "not_found", "Not marked yet");
      return ok(PAPER);
    });
    mocks.POST.mockImplementation(() => ok(start, 201));
    mocks.PUT.mockImplementation(() => ok(start));
  }

  it("opens the assigned attempt with only the assigned questions and the teacher's settings", async () => {
    mockAssigned(
      session({
        assignment_id: "pas_0123456789abcdef",
        assigned_question_ids: ["pq_sle_exam_style_b_02"],
        settings: { hints_allowed: false, instant_feedback: true },
      }),
    );
    render(<PaperWorkspace paperId={PAPER.paper_id} studentId={STUDENT} assignmentId="pas_0123456789abcdef" />);

    expect(await screen.findByText(/Set by your teacher · hints off · checking on/)).toBeTruthy();
    const start = mocks.POST.mock.calls.find(([p]) => String(p).endsWith("/sessions"))!;
    expect(start[1].body).toMatchObject({ student_id: STUDENT, assignment_id: "pas_0123456789abcdef" });
    expect(screen.queryByLabelText("Your answer to question 1")).toBeNull();
    expect(screen.getByLabelText("Your answer to question 2")).toBeTruthy();
    expect(screen.getByText(/Set by your teacher: 1 of 2 questions/)).toBeTruthy();
    expect(screen.queryByLabelText("Check as I go")).toBeNull();
  });

  it("doesn't offer a new attempt once an assignment is handed in", async () => {
    mockAssigned(
      session({
        assignment_id: "pas_0123456789abcdef",
        status: "submitted",
        submitted_at: "2026-12-18T09:12:00Z",
        submit_reason: "student",
      }),
    );
    render(<PaperWorkspace paperId={PAPER.paper_id} studentId={STUDENT} assignmentId="pas_0123456789abcdef" />);
    expect(await screen.findByText("Handed in to your teacher")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Start a new/ })).toBeNull();
  });

  it("lists papers set by the teacher in the library", async () => {
    mocks.GET.mockImplementation((path: string) => {
      if (path === "/api/v1/paper-assignments")
        return ok({
          assignments: [
            {
              assignment_id: "pas_0123456789abcdef",
              teacher_id: "tch_demo_khan",
              class_id: "cls_demo_grade10",
              student_id: STUDENT,
              paper_id: PAPER.paper_id,
              paper_title: "Simultaneous Linear Equations",
              paper_series: "Exam-style Set B",
              paper_question_ids: ["pq_sle_exam_style_b_02"],
              question_numbers: ["2"],
              whole_paper: false,
              mode: "guided",
              settings: { hints_allowed: true, instant_feedback: true },
              note: "Before Friday",
              due_at: null,
              status: "assigned",
              session_id: null,
              submitted_at: null,
              score: null,
              created_at: "2026-12-18T09:00:00Z",
            },
          ],
        });
      if (path === "/api/v1/assignments")
        return ok({
          assignments: [
            {
              assignment_id: "asg_0123456789abcdef",
              teacher_id: "tch_demo_khan",
              class_id: "cls_demo_grade10",
              student_id: STUDENT,
              topic_id: "topic_simultaneous_linear_equations",
              target: { type: "practice", question_ids: ["q_sle_002", "q_sle_001"], lesson_id: null },
              focus_misconception_id: "misc_sle_inconsistent_operation",
              note: "Revision after Exam-style Set B.",
              status: "assigned",
              created_at: "2026-12-18T10:00:00Z",
              updated_at: "2026-12-18T10:00:00Z",
            },
          ],
        });
      return ok({ papers: [] });
    });
    render(<PaperLibrary studentId={STUDENT} />);
    expect(await screen.findByRole("heading", { name: "From your teacher" })).toBeTruthy();
    expect(screen.getByText("Questions 2")).toBeTruthy();
    expect(screen.getByText("“Before Friday”")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Start" }).getAttribute("href")).toBe(
      `/student/papers/${PAPER.paper_id}?assignment=pas_0123456789abcdef`,
    );
    expect(await screen.findByText("2 practice questions")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Question 1" }).getAttribute("href")).toBe(
      "/student/practice/q_sle_002?assignment=asg_0123456789abcdef",
    );
  });
});
