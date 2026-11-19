/**
 * P05 practice workspace against a mocked API that returns responses in the shapes of Kabeer's
 * practice engine (P13–P15). These are NOT live backend results — the live run is reported
 * separately. Verdicts and hints here are fixtures, never produced by the frontend.
 */
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Annotation, Attempt, Hint, Question, StepCheckResult } from "@/lib/api/types";

import { PracticeEntry } from "../practice-entry";
import { attemptStorageKey } from "../use-practice-attempt";

const mocks = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PUT: vi.fn() }));
vi.mock("@/lib/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/client")>();
  return { ...actual, api: { GET: mocks.GET, POST: mocks.POST, PUT: mocks.PUT } };
});

const STUDENT = "stu_demo_ali";
const Q1: Question = {
  question_id: "q_sle_001",
  topic_id: "topic_simultaneous_linear_equations",
  objective_ids: [],
  concept_ids: [],
  title: "Eliminate by adding",
  prompt: "Solve the simultaneous equations 2x + y = 7 and x - y = 2.",
  prompt_latex: "2x + y = 7,\\quad x - y = 2",
  answer_variables: ["x", "y"],
  marks: 3,
  difficulty: "easy",
  source: { kind: "original", attribution: "AI Education Ecosystem team (sample)", license: null },
};

// Responses are copies, as over real HTTP (the UI must never share objects with the "server").
const ok = <T,>(data: T, status = 200) =>
  Promise.resolve({ data: structuredClone(data), error: undefined, response: new Response(null, { status }) });
const fail = (status: number, code: string, message: string, details: Record<string, unknown> | null = null) =>
  Promise.resolve({ data: undefined, error: { error: { code, message, details } }, response: new Response(null, { status }) });

function attempt(extra: Partial<Attempt> = {}): Attempt {
  return {
    attempt_id: "att_0123456789abcdef",
    student_id: STUDENT,
    question_id: "q_sle_001",
    topic_id: Q1.topic_id,
    assignment_id: null,
    mode: "guided",
    status: "in_progress",
    steps: [],
    hints: [],
    annotations: [],
    started_at: "2026-11-19T09:00:00Z",
    updated_at: "2026-11-19T09:00:00Z",
    completed_at: null,
    ...extra,
  };
}

let stepN = 0;
function check(verdict: StepCheckResult["verdict"], index: number, extra: Partial<StepCheckResult> = {}): StepCheckResult {
  stepN += 1;
  return {
    attempt_id: "att_0123456789abcdef",
    step_id: `step_${String(stepN).padStart(16, "0")}`,
    step_index: index,
    verdict,
    is_final_answer: false,
    confidence: verdict === "correct" || verdict === "incorrect" ? 1 : null,
    misconception: null,
    feedback: null,
    method: verdict === "unsupported" ? "none" : "symbolic",
    checked_at: "2026-11-19T09:01:00Z",
    ...extra,
  };
}

function hint(level: 1 | 2 | 3, text: string, stepId: string | null = null): Hint {
  return {
    hint_id: `hint_${level}${stepId ? "r" : "n"}00000000000000`.slice(0, 21),
    attempt_id: "att_0123456789abcdef",
    step_id: stepId,
    hint_level: level,
    max_hint_level: 3,
    text,
    misconception_id: null,
    reveals_answer: false,
    created_at: "2026-11-19T09:02:00Z",
  };
}

/** Mock routing for the endpoints the workspace calls. Override per test via the queues. */
let server: {
  attempt: Attempt | null;
  steps: (StepCheckResult | (() => ReturnType<typeof fail>))[];
  hints: (Hint | (() => ReturnType<typeof fail>))[];
  saves: Annotation[][];
  putImpl: ((list: Annotation[]) => Promise<unknown>) | null;
};

beforeEach(() => {
  stepN = 0;
  server = { attempt: null, steps: [], hints: [], saves: [], putImpl: null };
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    () => ({ left: 0, top: 0, x: 0, y: 0, right: 500, bottom: 300, width: 500, height: 300, toJSON() {} }) as DOMRect,
  );
  mocks.GET.mockReset().mockImplementation((path: string, init?: { params?: { path?: Record<string, string> } }) => {
    if (path === "/api/v1/curriculum/questions/{question_id}") {
      const id = init?.params?.path?.question_id;
      return id === "q_sle_001" || id === "q_sle_002"
        ? ok({ ...Q1, question_id: id, title: id === "q_sle_002" ? "Eliminate by subtracting" : Q1.title })
        : fail(404, "not_found", `Question '${id}' was not found.`, { id });
    }
    if (path === "/api/v1/curriculum/topics/{topic_id}") {
      return ok({ lessons: [{ lesson_id: "lesson_sle_elimination_intro", title: "Elimination" }] });
    }
    if (path === "/api/v1/practice/attempts/{attempt_id}") {
      return server.attempt && server.attempt.attempt_id === init?.params?.path?.attempt_id
        ? ok(server.attempt)
        : fail(404, "not_found", "Attempt not found.", null);
    }
    return fail(404, "not_found", "unknown", null);
  });
  mocks.POST.mockReset().mockImplementation((path: string, init: { body?: Record<string, unknown> }) => {
    if (path === "/api/v1/practice/attempts") {
      server.attempt = attempt({ question_id: String(init.body?.question_id), assignment_id: (init.body?.assignment_id as string) ?? null });
      return ok(server.attempt, 201);
    }
    if (path.endsWith("/steps")) {
      const next = server.steps.shift();
      if (!next) return fail(500, "internal_error", "no fixture", null);
      if (typeof next === "function") return next();
      server.attempt!.steps.push({ step_id: next.step_id, step_index: next.step_index, expression: String(init.body?.expression), input_format: "plain", latex: null, result: next, submitted_at: next.checked_at });
      return ok(next);
    }
    if (path.endsWith("/hints")) {
      const next = server.hints.shift();
      if (!next) return fail(500, "internal_error", "no fixture", null);
      if (typeof next === "function") return next();
      server.attempt!.hints.push(next);
      return ok(next);
    }
    if (path.endsWith("/complete")) {
      server.attempt = { ...server.attempt!, status: "completed", completed_at: "2026-11-19T09:10:00Z" };
      return ok(server.attempt);
    }
    return fail(404, "not_found", "unknown", null);
  });
  mocks.PUT.mockReset().mockImplementation((_path: string, init: { body: { annotations: Annotation[] } }) => {
    server.saves.push(init.body.annotations);
    if (server.putImpl) return server.putImpl(init.body.annotations);
    server.attempt = { ...server.attempt!, annotations: init.body.annotations };
    return ok(server.attempt);
  });
});
afterEach(() => vi.restoreAllMocks());

const postsTo = (suffix: string) => mocks.POST.mock.calls.filter(([p]) => String(p).endsWith(suffix));
const input = () => screen.getByLabelText(/^(Step|Try step) \d+/) as HTMLInputElement;

async function openStarted(questionId = "q_sle_001", assignmentId: string | null = null) {
  const view = render(<PracticeEntry questionId={questionId} assignmentId={assignmentId} />);
  const startButton = await screen.findByRole("button", { name: "Start practising" });
  await act(async () => fireEvent.click(startButton));
  await screen.findByText("Your working");
  return view;
}

async function submit(expression: string) {
  fireEvent.change(input(), { target: { value: expression } });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: /Check step|Checking/ })));
}

function remember(questionId = "q_sle_001", id = "att_0123456789abcdef") {
  window.localStorage.setItem(attemptStorageKey(STUDENT, questionId, null), id);
}

describe("question display", () => {
  it("shows the question, marks, rendered maths and attribution; no attempt until asked", async () => {
    render(<PracticeEntry questionId="q_sle_001" />);
    expect(await screen.findByText("Eliminate by adding")).toBeTruthy();
    expect(screen.getByText(/3 marks/)).toBeTruthy();
    expect(document.querySelector(".katex")).not.toBeNull();
    expect(screen.getByText(/AI Education Ecosystem team \(sample\)/)).toBeTruthy();
    expect(await screen.findByRole("button", { name: "Start practising" })).toBeTruthy();
    expect(postsTo("/practice/attempts")).toHaveLength(0);
    expect(screen.getByRole("link", { name: /All questions/ }).getAttribute("href")).toBe(
      "/student/practice?topic=topic_simultaneous_linear_equations",
    );
  });

  it("an unknown question shows an error", async () => {
    render(<PracticeEntry questionId="q_missing" />);
    expect(await screen.findByText(/Question 'q_missing' was not found/)).toBeTruthy();
  });
});

describe("attempts", () => {
  it("starts a guided attempt with the seeded student and remembers it", async () => {
    await openStarted();
    expect(postsTo("/practice/attempts")[0][1].body).toEqual({
      student_id: STUDENT,
      question_id: "q_sle_001",
      mode: "guided",
      assignment_id: null,
    });
    expect(window.localStorage.getItem(attemptStorageKey(STUDENT, "q_sle_001", null))).toBe("att_0123456789abcdef");
  });

  it("sends the assignment ID when opened from an assignment", async () => {
    await openStarted("q_sle_001", "asg_4a5b6c7d8e9f0a1b");
    expect(postsTo("/practice/attempts")[0][1].body.assignment_id).toBe("asg_4a5b6c7d8e9f0a1b");
    expect(screen.getByText(/Set by your teacher/)).toBeTruthy();
  });

  it("resumes the remembered attempt with its steps and hints, without starting a new one", async () => {
    server.attempt = attempt({
      steps: [{ step_id: "step_0000000000000001", step_index: 0, expression: "3x = 9", input_format: "plain", latex: null, result: check("correct", 0), submitted_at: "t" }],
      hints: [hint(1, "Think about which unknown cancels.")],
    });
    remember();
    render(<PracticeEntry questionId="q_sle_001" />);
    expect(await screen.findByText("Think about which unknown cancels.")).toBeTruthy();
    expect(document.querySelector('[data-verdict="correct"]')).not.toBeNull();
    expect(postsTo("/practice/attempts")).toHaveLength(0);
    expect(input().labels?.[0]?.textContent).toBe("Step 2");
  });

  it("never reuses an attempt from another question", async () => {
    server.attempt = attempt({ question_id: "q_sle_001" });
    remember("q_sle_002"); // a wrong ID stored under q_sle_002
    render(<PracticeEntry questionId="q_sle_002" />);
    expect(await screen.findByRole("button", { name: "Start practising" })).toBeTruthy();
    expect(window.localStorage.getItem(attemptStorageKey(STUDENT, "q_sle_002", null))).toBeNull();
  });

  it("a forgotten/deleted attempt falls back to a fresh start", async () => {
    remember("q_sle_001", "att_ffffffffffffffff");
    render(<PracticeEntry questionId="q_sle_001" />);
    expect(await screen.findByRole("button", { name: "Start practising" })).toBeTruthy();
  });

  it("a completed attempt opens read-only with its summary", async () => {
    server.attempt = attempt({
      status: "completed",
      completed_at: "2026-11-19T09:10:00Z",
      steps: [{ step_id: "step_0000000000000001", step_index: 0, expression: "x = 3, y = 1", input_format: "plain", latex: null, result: check("correct", 0, { is_final_answer: true }), submitted_at: "t" }],
    });
    remember();
    render(<PracticeEntry questionId="q_sle_001" />);
    expect(await screen.findByText(/Question complete/)).toBeTruthy();
    expect(screen.getByText("Completed")).toBeTruthy();
    expect(screen.queryByLabelText(/^Step \d/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Get a hint/ })).toBeNull();
    expect(screen.queryByRole("toolbar", { name: "Annotation tools" })).toBeNull();
  });

  it("shows a clear state when the practice engine isn't available on this backend (501)", async () => {
    mocks.POST.mockImplementationOnce(() => fail(501, "not_implemented", "Not implemented yet.", { issue: "P15", owner: "Kabeer" }));
    render(<PracticeEntry questionId="q_sle_001" />);
    const startButton = await screen.findByRole("button", { name: "Start practising" });
  await act(async () => fireEvent.click(startButton));
    expect(await screen.findByText(/Not built yet \(P15\)/)).toBeTruthy();
    expect(screen.getByText(/Kabeer/)).toBeTruthy();
  });
});

describe("step checking", () => {
  it("shows all four verdicts with text, not colour alone", async () => {
    await openStarted();
    server.steps.push(
      check("correct", 0, { feedback: "Correct." }),
      check("uncertain", 1, { feedback: "That doesn't move the solution forward." }),
      check("unsupported", 2, { feedback: "Write an equation using x and y." }),
    );
    await submit("3x = 9");
    await submit("x = x");
    expect(screen.getByText("Can't check this one")).toBeTruthy();
    expect(screen.getByText(/isn't marked wrong/)).toBeTruthy();
    await submit("3x + 2");
    expect(screen.getByText("Format not recognised")).toBeTruthy();
    expect(screen.getByText(/doesn't mean your maths is wrong/)).toBeTruthy();
    expect(screen.getByText("Correct")).toBeTruthy();
    expect(postsTo("/steps").map(([, init]) => init.body)).toEqual([
      { step_index: 0, expression: "3x = 9", input_format: "plain" },
      { step_index: 1, expression: "x = x", input_format: "plain" },
      { step_index: 2, expression: "3x + 2", input_format: "plain" },
    ]);
  });

  it("an incorrect step can be corrected at the same position; the earlier try is kept", async () => {
    await openStarted();
    server.steps.push(
      check("incorrect", 0, { feedback: "Check the sign of y.", misconception: { misconception_id: "misc_sle_sign_error_negative_term", label: "Sign error with a negative term", confidence: 0.9 } }),
      check("correct", 0, { feedback: "Correct." }),
    );
    await submit("3x = 5");
    expect(screen.getByText("Not quite")).toBeTruthy();
    expect(screen.getByText(/Sign error with a negative term/)).toBeTruthy();
    expect(input().labels?.[0]?.textContent).toBe("Try step 1 again");
    await submit("3x = 9");
    expect(postsTo("/steps")[1][1].body.step_index).toBe(0);
    expect(screen.getByText("Earlier tries (1)")).toBeTruthy();
    expect(document.querySelectorAll("[data-step-index]")).toHaveLength(1);
  });

  it("double-clicking Check sends only one step", async () => {
    await openStarted();
    let release!: () => void;
    server.steps.push(() => new Promise((r) => (release = () => r(ok(check("correct", 0)) as never))) as never);
    fireEvent.change(input(), { target: { value: "3x = 9" } });
    const button = screen.getByRole("button", { name: "Check step" });
    fireEvent.click(button);
    fireEvent.click(button);
    expect(postsTo("/steps")).toHaveLength(1);
    await act(async () => release());
  });

  it("guides the format while typing and keeps the text if checking fails", async () => {
    await openStarted();
    fireEvent.change(input(), { target: { value: "3x + 2" } });
    expect(screen.getByText(/as an equation with =/)).toBeTruthy();
    server.steps.push(() => fail(409, "conflict", "step_index 3 skips ahead; the next step is 0.", { expected_max_step_index: 0 }));
    await submit("x = 4");
    expect(screen.getByText(/skips ahead/)).toBeTruthy();
    expect(input().value).toBe("x = 4");
  });

  it("marks the final answer and invites the student to finish", async () => {
    await openStarted();
    server.steps.push(check("correct", 0, { is_final_answer: true, feedback: "Correct. That completes the question." }));
    await submit("x = 3, y = 1");
    expect(screen.getByText("★ Final answer")).toBeTruthy();
    expect(screen.getByText(/That's the final answer/)).toBeTruthy();
  });
});

describe("hints", () => {
  it("shows levels 1 → 2 → 3 from the server, then explains when they run out", async () => {
    await openStarted();
    server.hints.push(
      hint(1, "Which unknown can you get rid of?"),
      hint(2, "Add the two equations."),
      hint(3, "Adding gives 3x = 9."),
      () => fail(409, "conflict", "All hints for this step have been used.", { max_hint_level: 3, step_id: null }),
    );
    for (let i = 0; i < 3; i++) {
      await act(async () => fireEvent.click(screen.getByRole("button", { name: /Get (a|another) hint/ })));
    }
    expect([...document.querySelectorAll("[data-hint-level]")].map((e) => e.getAttribute("data-hint-level"))).toEqual(["1", "2", "3"]);
    expect(screen.getByText(/Level 3 of 3 · Next step/)).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Get another hint" })));
    expect(screen.getByText(/used all three hints/)).toBeTruthy();
    expect(postsTo("/hints").every(([, init]) => init.body.step_id === null && !("hint_level" in init.body))).toBe(true);
  });

  it("asks for a repair hint about an incorrect step by its step_id", async () => {
    await openStarted();
    const wrong = check("incorrect", 0, { feedback: "Not quite." });
    server.steps.push(wrong);
    server.hints.push(hint(1, "Look at the sign of y in the second equation.", wrong.step_id));
    await submit("3x = 5");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Hint for this step" })));
    expect(postsTo("/hints")[0][1].body).toEqual({ step_id: wrong.step_id });
    expect(screen.getByText(/about step 1/)).toBeTruthy();
  });

  it("hints survive a refresh because they come back from the server", async () => {
    const first = await openStarted();
    server.hints.push(hint(1, "Which unknown can you get rid of?"));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Get a hint" })));
    first.unmount();
    render(<PracticeEntry questionId="q_sle_001" />);
    expect(await screen.findByText("Which unknown can you get rid of?")).toBeTruthy();
    expect(postsTo("/practice/attempts")).toHaveLength(1);
  });
});

describe("annotations", () => {
  const layer = (name: string) => screen.getByRole("img", { name: new RegExp(`^${name}`) });
  function draw(el: Element, points: [number, number][]) {
    const [a, ...rest] = points;
    fireEvent.pointerDown(el, { pointerId: 1, clientX: a[0], clientY: a[1], button: 0, pointerType: "mouse" });
    for (const [x, y] of rest) fireEvent.pointerMove(el, { pointerId: 1, clientX: x, clientY: y, pointerType: "mouse" });
    fireEvent.pointerUp(el, { pointerId: 1, pointerType: "mouse" });
  }
  const questionTools = () => screen.getAllByRole("toolbar", { name: "Annotation tools" })[0];

  it("pen and highlighter marks on the question are saved as Annotation objects", async () => {
    await openStarted();
    fireEvent.click(questionTools().querySelector('[aria-label="Pen"]')!);
    draw(layer("Question notes"), [[10, 10], [100, 20]]);
    fireEvent.click(questionTools().querySelector('[aria-label="Highlighter"]')!);
    draw(layer("Question notes"), [[10, 60], [200, 60]]);
    await waitFor(() => expect(server.saves.length).toBeGreaterThan(0), { timeout: 2500 });
    await waitFor(() => expect(screen.getByText(/All changes saved/)).toBeTruthy(), { timeout: 2500 });
    const saved = server.saves.at(-1)!;
    expect(saved.map((a) => [a.target, a.kind])).toEqual([["question", "freehand"], ["question", "highlight"]]);
    expect(saved[0].annotation_id).toMatch(/^ann_[a-z0-9_]+$/);
    expect(saved[0].data).toMatchObject({ format: "stroke-v1", tool: "pen", board_width: 1000 });
  });

  it("eraser and undo change the saved list; restored marks come back from the server", async () => {
    const first = await openStarted();
    fireEvent.click(questionTools().querySelector('[aria-label="Pen"]')!);
    draw(layer("Question notes"), [[10, 10], [100, 10]]);
    draw(layer("Question notes"), [[10, 100], [100, 100]]);
    fireEvent.click(questionTools().querySelector('[aria-label^="Eraser"]')!);
    draw(layer("Question notes"), [[50, 10]]);
    expect(layer("Question notes").querySelectorAll("path")).toHaveLength(1);
    fireEvent.click(screen.getAllByRole("button", { name: "Undo my last mark" })[0]);
    expect(layer("Question notes").querySelectorAll("path")).toHaveLength(2);
    await waitFor(() => expect(server.saves.at(-1)).toHaveLength(2), { timeout: 2500 });
    first.unmount();
    render(<PracticeEntry questionId="q_sle_001" />);
    await screen.findByText("Your working");
    expect(layer("Question notes").querySelectorAll("path")).toHaveLength(2);
  });

  it("an older save finishing late never overwrites newer marks", async () => {
    await openStarted();
    const pending: (() => void)[] = [];
    server.putImpl = () => new Promise((r) => pending.push(() => r(ok(server.attempt))));
    fireEvent.click(questionTools().querySelector('[aria-label="Pen"]')!);
    draw(layer("Question notes"), [[10, 10], [100, 10]]);
    await waitFor(() => expect(server.saves).toHaveLength(1), { timeout: 2500 });
    draw(layer("Question notes"), [[10, 100], [100, 100]]); // newer change while the first save is in flight
    await act(async () => pending.shift()!());
    expect(screen.queryByText(/All changes saved/)).toBeNull(); // first save is stale
    await waitFor(() => expect(server.saves).toHaveLength(2), { timeout: 2500 });
    expect(server.saves[1]).toHaveLength(2);
    await act(async () => pending.shift()!());
    expect(await screen.findByText(/All changes saved/)).toBeTruthy();
  });

  it("a failed save is shown as not saved and can be retried", async () => {
    await openStarted();
    server.putImpl = () => fail(500, "internal_error", "boom");
    fireEvent.click(questionTools().querySelector('[aria-label="Pen"]')!);
    draw(layer("Question notes"), [[10, 10], [100, 10]]);
    expect(await screen.findByText(/Drawing not saved/, {}, { timeout: 2500 })).toBeTruthy();
    server.putImpl = null;
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Retry" })));
    expect(await screen.findByText(/All changes saved/)).toBeTruthy();
  });
});

describe("completion", () => {
  it("finishing after the final answer shows the summary and locks the attempt, also after refresh", async () => {
    const first = await openStarted();
    server.steps.push(check("correct", 0, { is_final_answer: true, feedback: "Correct. That completes the question." }));
    await submit("x = 3, y = 1");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Finish attempt" })));
    expect(postsTo("/complete")).toHaveLength(1);
    expect(await screen.findByText(/Question complete/)).toBeTruthy();
    expect(screen.queryByLabelText(/^Step \d/)).toBeNull();
    first.unmount();
    render(<PracticeEntry questionId="q_sle_001" />);
    expect(await screen.findByText(/Question complete/)).toBeTruthy();
  });

  it("finishing early needs a second press", async () => {
    await openStarted();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Finish attempt" })));
    expect(postsTo("/complete")).toHaveLength(0);
    expect(screen.getByText(/haven't reached the final answer/)).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Finish anyway?" })));
    expect(postsTo("/complete")).toHaveLength(1);
    expect(await screen.findByText("Attempt finished")).toBeTruthy();
  });

  it("links to the AI tutor with this question as context", async () => {
    await openStarted();
    expect(screen.getByRole("link", { name: /Ask the AI tutor/ }).getAttribute("href")).toBe(
      "/student/lesson/lesson_sle_elimination_intro?question=q_sle_001",
    );
  });
});
