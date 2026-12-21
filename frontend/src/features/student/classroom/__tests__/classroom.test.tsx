/**
 * The classroom as the student meets it: questions answered on the board, once; the tutor waits;
 * the transcript can be read while it talks; full screen without re-mounting; tutor setup.
 * API mocked at the network boundary, sound off.
 */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ChatMessage, Lesson, LessonSession, TutorQuestion } from "@/lib/api/types";

import { FakeRecognition, installSpeechFakes } from "../../voice/__tests__/fakes";
import { boardPages, buildTimeline } from "../../whiteboard/board-model";
import { ClassroomView } from "../classroom";

const mocks = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn(), PATCH: vi.fn() }));
vi.mock("@/lib/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/client")>();
  return { ...actual, api: { GET: mocks.GET, POST: mocks.POST, PATCH: mocks.PATCH } };
});

const LESSON: Lesson = {
  lesson_id: "lesson_cell_nucleus_mitochondria",
  topic_id: "topic_cell_structure",
  title: "The nucleus and mitochondria",
  objective_ids: [],
  concept_ids: [],
  summary: "",
  worked_examples: [],
};
const KEY = `aiee.instructor-session:stu_demo_ali:${LESSON.topic_id}:${LESSON.lesson_id}`;

function question(over: Partial<TutorQuestion> = {}): TutorQuestion {
  return {
    question_id: "tq_0000000000000001",
    unit_id: "unit_cell",
    prompt: "Where does respiration happen?\nA. Nucleus\nB. Mitochondria\nC. Membrane",
    prompt_speech: "Where does respiration happen?",
    answer_format: "choice",
    variables: [],
    choices: ["Nucleus", "Mitochondria", "Membrane"],
    answer_example: null,
    difficulty: "easy",
    attempt: 1,
    asked_at: "2026-12-01T09:00:00Z",
    interaction: { kind: "choice", allow_working: false, unit: null, visual: null, targets: [] },
    ...over,
  };
}

let n = 0;
function tutorMessage(q: TutorQuestion | null, over: Record<string, unknown> = {}): ChatMessage {
  n += 1;
  const id = `msg_${String(n).padStart(16, "0")}`;
  return {
    message_id: id,
    session_id: "ses_0123456789abcdef",
    role: "instructor",
    text: `Line one of ${n}.\n\nOver to you ${n}.`,
    input_mode: null,
    speech_text: "x",
    whiteboard_actions: [{ type: "write_text", action_id: "wb_001", text: `Board ${n}` }],
    created_at: "2026-12-01T09:00:00Z",
    tutor: {
      move: "introduce",
      phase: "awaiting_answer",
      stage: "try_it",
      lesson_state: "WAIT_FOR_ANSWER",
      lesson_states: ["WAIT_FOR_ANSWER"],
      unit_id: "unit_cell",
      unit_title: "Inside a cell",
      unit_index: 0,
      unit_count: 2,
      mastery: 0.3,
      strategy: "step_by_step",
      personality: "juicy_gossip",
      rendered_by: "offline",
      awaiting_question_id: q?.question_id ?? null,
      assessment: null,
      events: [
        { type: "speak", event_id: "ev_001", beat: 0, text: `Line one of ${n}.`, speech_text: "a", tone: "playful", gesture: "explain", pause_after_ms: 0 },
        { type: "write_board", event_id: "ev_002", beat: 0, action_id: "wb_001", gesture: "write" },
        { type: "speak", event_id: "ev_003", beat: 1, text: `Over to you ${n}.`, speech_text: "b", tone: "curious", gesture: "listen", pause_after_ms: 0 },
        ...(q ? [{ type: "ask_question", event_id: "ev_004", question: q }] : []),
        { type: "await_input", event_id: "ev_005", question_id: q?.question_id ?? null, accepts: ["text", "voice"], placeholder: null, suggestions: [] },
      ],
      ...over,
    },
  } as unknown as ChatMessage;
}
const student = (text: string): ChatMessage =>
  ({ message_id: `msg_s${String(++n).padStart(15, "0")}`, session_id: "ses_0123456789abcdef", role: "student", text, input_mode: "text", speech_text: null, whiteboard_actions: [], created_at: "2026-12-01T09:00:00Z" }) as unknown as ChatMessage;
const session = (messages: ChatMessage[]): LessonSession =>
  ({ session_id: "ses_0123456789abcdef", student_id: "stu_demo_ali", context: { topic_id: LESSON.topic_id, lesson_id: LESSON.lesson_id }, status: "active", mode: "adaptive", tutor: null, messages, created_at: "2026-12-01T09:00:00Z" }) as unknown as LessonSession;
const ok = <T,>(data: T, status = 200) => Promise.resolve({ data, error: undefined, response: new Response(null, { status }) });
const fail = (status: number, code: string, details: object = {}) =>
  Promise.resolve({ data: undefined, error: { error: { code, message: "Problem", details } }, response: new Response(null, { status }) });

let first: ChatMessage;
let reply: () => Promise<unknown>;
const sent = () => mocks.POST.mock.calls.filter(([p]) => String(p).endsWith("/messages")).map(([, i]) => i.body);

beforeEach(() => {
  n = 0;
  first = tutorMessage(question());
  mocks.GET.mockReset().mockImplementation(() => fail(503, "service_unavailable"));
  mocks.PATCH.mockReset();
  reply = () => ok({ student_message: student("B"), instructor_message: tutorMessage(question({ question_id: "tq_0000000000000002" })) });
  mocks.POST.mockReset().mockImplementation((path: string) => (path.endsWith("/messages") ? reply() : ok(session([first]), 201)));
});
afterEach(() => vi.useRealTimers());

async function start() {
  render(<ClassroomView lesson={LESSON} />);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Start lesson" })));
}
const dock = () => screen.queryByRole("region", { name: "Your answer" });
const skip = () => act(async () => fireEvent.click(screen.getByRole("button", { name: "Skip to the end" })));

describe("questions are answered on the board", () => {
  it("hides and restores the presenter without losing the board or the selected answer", async () => {
    await start();
    await skip();
    const selected = within(dock()!).getByRole("radio", { name: /Mitochondria/ });
    fireEvent.click(selected);
    const board = document.querySelector("[data-board-root]")!;
    const before = board.querySelectorAll("[data-key]").length;
    fireEvent.click(screen.getByRole("button", { name: "Hide tutor character" }));
    expect(board.querySelector("[data-character-state]")).toBeNull();
    expect(board.querySelectorAll("[data-key]")).toHaveLength(before);
    expect(selected.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(screen.getByRole("button", { name: "Show tutor character" }));
    expect(board.querySelector("[data-character-state]")).toBeTruthy();
    expect(sent()).toEqual([]);
  });

  it("waits until the tutor has finished, then shows the options; nothing is sent until chosen", async () => {
    await start();
    expect(dock()).toBeNull();
    await skip();
    const options = within(dock()!).getAllByRole("radio");
    expect(options.map((o) => o.textContent)).toEqual(["AA: Nucleus", "BB: Mitochondria", "CC: Membrane"]);
    expect(within(dock()!).getByTestId("board-question").textContent).toBe("Where does respiration happen?");
    expect((within(dock()!).getByRole("button", { name: "Check my answer" }) as HTMLButtonElement).disabled).toBe(true);
    expect(sent()).toHaveLength(0);
  });

  it("sends the choice once, tied to its question, even when pressed repeatedly", async () => {
    let finish: (v: unknown) => void = () => {};
    const answer = reply;
    reply = () => new Promise((resolve) => (finish = resolve)).then(() => answer());
    await start();
    await skip();
    fireEvent.click(within(dock()!).getByRole("radio", { name: /Mitochondria/ }));
    const button = within(dock()!).getByRole("button", { name: "Check my answer" });
    await act(async () => {
      fireEvent.click(button);
      fireEvent.click(button);
      fireEvent.click(button);
    });
    expect(within(dock()!).getByText("Checking…")).toBeTruthy();
    await act(async () => finish(null));
    expect(sent()).toEqual([
      { student_id: "stu_demo_ali", text: "Mitochondria", input_mode: "text", question_id: "tq_0000000000000001", client_at: expect.any(String) },
    ]);
  });

  it("picks options from the keyboard, but not while typing elsewhere", async () => {
    await start();
    await skip();
    fireEvent.keyDown(window, { key: "b" });
    expect(within(dock()!).getByRole("radio", { name: /Mitochondria/ }).getAttribute("aria-checked")).toBe("true");
    fireEvent.keyDown(screen.getByLabelText("Message the AI instructor"), { key: "c", bubbles: true });
    expect(within(dock()!).getByRole("radio", { name: /Membrane/ }).getAttribute("aria-checked")).toBe("false");
  });

  it.each([
    ["true_false", { answer_format: "choice", choices: ["yes", "no"], prompt: "Is it?" }, async () => fireEvent.click(screen.getByRole("button", { name: "yes" })), "yes"],
    [
      "values",
      { answer_format: "values", choices: [], variables: ["x", "y"], prompt: "Solve" },
      async () => {
        fireEvent.change(screen.getByLabelText("Value of x"), { target: { value: "3" } });
        fireEvent.click(screen.getByRole("button", { name: "Check my answer" }));
      },
      "x = 3",
    ],
    [
      "equation",
      { answer_format: "equation", choices: [], variables: ["x", "y"], prompt: "Add them" },
      async () => {
        fireEvent.change(screen.getByLabelText("Your equation"), { target: { value: "2x = 14" } });
        fireEvent.click(screen.getByRole("button", { name: "Check my answer" }));
      },
      "2x = 14",
    ],
    [
      "short_text",
      { answer_format: "free_text", choices: [], prompt: "Why?" },
      async () => {
        fireEvent.change(screen.getByRole("textbox", { name: "Your answer" }), { target: { value: "because" } });
        fireEvent.keyDown(screen.getByRole("textbox", { name: "Your answer" }), { key: "Enter" });
      },
      "because",
    ],
  ])("has a fitting widget for %s", async (kind, over, answer, text) => {
    first = tutorMessage(question({ ...(over as Partial<TutorQuestion>), interaction: { kind: kind as "values", allow_working: false, unit: null, visual: null, targets: [] } }));
    await start();
    await skip();
    await act(async () => void (await answer()));
    expect(sent()[0]).toMatchObject({ text, question_id: "tq_0000000000000001" });
  });

  it("lets the student click a part of a diagram", async () => {
    first = tutorMessage(
      question({
        prompt: "Click it",
        choices: ["A", "B"],
        interaction: {
          kind: "label_diagram",
          allow_working: false,
          unit: null,
          visual: { type: "draw_figure", action_id: "wb_000", title: "Click", parts: [
            { id: "p1", x: 3, y: 3, rx: 1, ry: 1, label: "A", label_x: 7, label_y: 5 },
            { id: "p2", x: 5, y: 2, rx: 1, ry: 1, label: "B", label_x: 7, label_y: 2 },
          ] },
          targets: [{ value: "A", part_id: "p1" }, { value: "B", part_id: "p2" }],
        },
      }),
    );
    await start();
    await skip();
    fireEvent.click(dock()!.querySelector("[data-part=p2]")!);
    expect(within(dock()!).getByRole("radio", { name: "Part B" }).getAttribute("aria-checked")).toBe("true");
    await act(async () => fireEvent.click(within(dock()!).getByRole("button", { name: "Check my answer" })));
    expect(sent()[0].text).toBe("B");
  });

  it("lets the student pick a point on a graph, by click or keyboard", async () => {
    first = tutorMessage(
      question({
        answer_format: "values",
        choices: [],
        variables: ["x", "y"],
        prompt: "Click the crossing",
        interaction: {
          kind: "graph_point",
          allow_working: false,
          unit: null,
          visual: { type: "plot_function", action_id: "wb_000", title: "Lines", functions: [{ expression: "x" }], x_range: [-7, 7], y_range: [-7, 7] },
          targets: [],
        },
      }),
    );
    await start();
    await skip();
    const graph = within(dock()!).getByTestId("graph");
    graph.getBoundingClientRect = () => ({ left: 0, top: 0, width: 140, height: 140 }) as DOMRect;
    fireEvent.click(graph, { clientX: 90.4, clientY: 49 }); // (2.04, 2.1) snaps to (2, 2)
    expect(within(dock()!).getByText("x = 2, y = 2")).toBeTruthy();
    const area = within(dock()!).getByRole("application");
    fireEvent.keyDown(area, { key: "ArrowLeft" });
    await act(async () => fireEvent.keyDown(area, { key: "Enter" }));
    expect(sent()[0].text).toBe("x = 1, y = 2");
  });

  it("still shows the question after the tutor was asked to wait (that turn doesn't repeat it)", async () => {
    const waiting = tutorMessage(null, { awaiting_question_id: "tq_0000000000000001", move: "pause" });
    window.localStorage.setItem(KEY, "ses_0123456789abcdef");
    mocks.GET.mockImplementation((path: string) => (path.includes("/sessions/") ? ok(session([first, student("wait"), waiting])) : fail(503, "service_unavailable")));
    render(<ClassroomView lesson={LESSON} />);
    expect(await within(await screen.findByRole("region", { name: "Your answer" })).findByTestId("board-question")).toBeTruthy();
  });
});

describe("when things go wrong", () => {
  it("keeps the answer on the board when it couldn't be sent", async () => {
    reply = () => Promise.reject(new TypeError("Failed to fetch"));
    first = tutorMessage(question({ answer_format: "free_text", choices: [], prompt: "Why?", interaction: null }));
    await start();
    await skip();
    fireEvent.change(screen.getByRole("textbox", { name: "Your answer" }), { target: { value: "my long answer" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Check my answer" })));
    expect((screen.getByRole("textbox", { name: "Your answer" }) as HTMLTextAreaElement).value).toBe("my long answer");
    expect(within(dock()!).getByText(/wasn't sent/)).toBeTruthy();
  });

  it("catches up when another tab has already moved the lesson on", async () => {
    reply = () => fail(409, "conflict", { reason: "stale_question" });
    const newer = tutorMessage(question({ question_id: "tq_0000000000000009", prompt: "The newer question", choices: [], answer_format: "free_text", interaction: null }));
    mocks.GET.mockImplementation((path: string) => (path.includes("/sessions/") ? ok(session([first, student("x"), newer])) : fail(503, "service_unavailable")));
    await start();
    await skip();
    fireEvent.click(within(dock()!).getByRole("radio", { name: /Nucleus/ }));
    await act(async () => fireEvent.click(within(dock()!).getByRole("button", { name: "Check my answer" })));
    expect(await within(dock()!).findByText("The newer question")).toBeTruthy();
  });

  it("offers to try again when the lesson can't start", async () => {
    mocks.POST.mockImplementation(() => fail(503, "service_unavailable"));
    await start();
    expect(screen.getByText(/works without the tutor/)).toBeTruthy();
  });

  it("restores a lesson without replaying it or sending anything", async () => {
    window.localStorage.setItem(KEY, "ses_0123456789abcdef");
    mocks.GET.mockImplementation((path: string) => (path.includes("/sessions/") ? ok(session([first])) : fail(503, "service_unavailable")));
    render(<ClassroomView lesson={LESSON} />);
    expect(await screen.findByRole("region", { name: "Your answer" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Skip to the end" })).toBeNull();
    expect(screen.getByRole("list", { name: "Instructor's working" }).textContent).toContain("Board 1");
    expect(mocks.POST).not.toHaveBeenCalled();
  });
});

/** A two-beat turn: "Board A" is written in beat 0, "Board B" in beat 1, then the question. */
function twoBeatTurn(q: TutorQuestion): ChatMessage {
  const m = tutorMessage(q) as unknown as { message_id: string; whiteboard_actions: unknown[]; tutor: { events: unknown[] } };
  m.whiteboard_actions = [
    { type: "write_text", action_id: "wb_001", text: "Board A" },
    { type: "write_text", action_id: "wb_002", text: "Board B" },
  ];
  m.tutor.events = [
    { type: "speak", event_id: "ev_001", beat: 0, text: "Line one, the nucleus.", speech_text: "a", tone: "playful", gesture: "explain", pause_after_ms: 0 },
    { type: "write_board", event_id: "ev_002", beat: 0, action_id: "wb_001", gesture: "write" },
    { type: "speak", event_id: "ev_003", beat: 1, text: "Line two, the mitochondria.", speech_text: "b", tone: "playful", gesture: "explain", pause_after_ms: 0 },
    { type: "write_board", event_id: "ev_004", beat: 1, action_id: "wb_002", gesture: "write" },
    { type: "speak", event_id: "ev_005", beat: 2, text: "Over to you.", speech_text: "c", tone: "curious", gesture: "listen", pause_after_ms: 0 },
    { type: "ask_question", event_id: "ev_006", question: q },
    { type: "await_input", event_id: "ev_007", question_id: q.question_id, accepts: ["text", "voice"], placeholder: null, suggestions: [] },
  ];
  return m as unknown as ChatMessage;
}

function sideAnswer(resumes: { message_id: string; beat: number } | null): ChatMessage {
  const m = tutorMessage(null, { move: "answer_question", resumes }) as unknown as { tutor: { events: unknown[] } };
  m.tutor.events = [
    { type: "speak", event_id: "ev_001", beat: 0, text: "DNA is the genetic material.", speech_text: "x", tone: "neutral", gesture: "explain", pause_after_ms: 0 },
    { type: "speak", event_id: "ev_002", beat: 1, text: "Back to where we were.", speech_text: "y", tone: "neutral", gesture: "point", pause_after_ms: 0 },
    { type: "await_input", event_id: "ev_003", question_id: null, accepts: ["text", "voice"], placeholder: null, suggestions: [] },
  ];
  return m as unknown as ChatMessage;
}

const boardText = () => document.querySelector("[data-board-root]")?.textContent ?? "";
const ask = (text: string) => {
  fireEvent.change(screen.getAllByRole("textbox", { name: "Message the AI instructor" })[0], { target: { value: text } });
  return act(async () => fireEvent.click(screen.getAllByRole("button", { name: "Send" })[0]));
};

describe("cutting in while the tutor talks", () => {
  it("stops, answers, then carries on from the beat that was cut, never replaying the rest", async () => {
    first = twoBeatTurn(question());
    reply = () => ok({ student_message: student("what is DNA?"), instructor_message: sideAnswer({ message_id: first.message_id, beat: 0 }) });
    await start();
    expect(screen.getByTestId("subtitles").textContent).toContain("Line one, the nucleus.");
    await ask("what is DNA?");
    expect(sent()).toEqual([
      expect.objectContaining({ text: "what is DNA?", interruption: { message_id: first.message_id, beat: 0 } }),
    ]);
    // The side answer plays; what the student hadn't reached yet stays off the board.
    expect(screen.getByTestId("subtitles").textContent).toContain("DNA is the genetic material.");
    expect(boardText()).not.toContain("Board B");
    expect(screen.getByTestId("transcript").textContent).not.toContain("Line two"); // not heard yet
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Skip to the end" })));
    await act(async () => void (await new Promise((r) => setTimeout(r, 5)))); // the reply has ended
    // Then the interrupted turn carries on from the cut beat.
    expect(screen.getByTestId("subtitles").textContent).toContain("Line one, the nucleus.");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Next part" })));
    expect(screen.getByTestId("subtitles").textContent).toContain("Line two, the mitochondria.");
    expect(sent()).toHaveLength(1);
  });

  it("drops the interrupted turn when the lesson has moved on", async () => {
    first = twoBeatTurn(question());
    reply = () => ok({ student_message: student("explain differently"), instructor_message: sideAnswer(null) });
    await start();
    await ask("explain it differently");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Skip to the end" })));
    await act(async () => void (await new Promise((r) => setTimeout(r, 5))));
    expect(boardText()).toContain("Board B"); // nothing held back any more
    expect(screen.queryByRole("button", { name: "Skip to the end" })).toBeNull(); // no stale replay
  });

  it("pauses as soon as the student starts typing, and 'wait' / 'carry on' need no round trip", async () => {
    first = twoBeatTurn(question());
    await start();
    fireEvent.change(screen.getAllByRole("textbox", { name: "Message the AI instructor" })[0], { target: { value: "w" } });
    expect(screen.getByRole("button", { name: "Continue" })).toBeTruthy();
    await ask("carry on");
    expect(screen.getByRole("button", { name: "Wait" })).toBeTruthy();
    await ask("wait");
    expect(screen.getByRole("button", { name: "Continue" })).toBeTruthy();
    expect(sent()).toHaveLength(0);
  });

  it("hands-free: talking over the tutor cuts in, its own voice doesn't, and the words are sent", async () => {
    const speech = installSpeechFakes();
    try {
      first = twoBeatTurn(question());
      reply = () => ok({ student_message: student("hang on why"), instructor_message: sideAnswer({ message_id: first.message_id, beat: 0 }) });
      await start();
      await act(async () => fireEvent.click(screen.getByRole("button", { name: "Hands-free" })));
      expect(screen.getByRole("button", { name: "Hands-free" }).getAttribute("aria-pressed")).toBe("true");
      const rec = FakeRecognition.last;
      act(() => rec.result([["line one the nucleus", false]])); // the tutor heard through the speakers
      expect(screen.getByRole("button", { name: "Wait" })).toBeTruthy();
      act(() => rec.result([["hang on why", false]]));
      expect(screen.getByRole("button", { name: "Continue" })).toBeTruthy(); // stopped mid-beat
      await act(async () => {
        rec.result([["hang on why does it need DNA", true]]);
        rec.end();
      });
      expect(sent()).toEqual([
        expect.objectContaining({ text: "hang on why does it need DNA", input_mode: "voice", interruption: { message_id: first.message_id, beat: 0 } }),
      ]);
    } finally {
      speech.uninstall();
    }
  });

  it("hands-free falls back to typing when the microphone can't be used", async () => {
    const speech = installSpeechFakes();
    try {
      await start();
      await act(async () => fireEvent.click(screen.getByRole("button", { name: "Hands-free" })));
      await act(async () => {
        FakeRecognition.last.error("not-allowed");
        FakeRecognition.last.end();
        await new Promise((r) => setTimeout(r, 5));
      });
      await act(async () => void (await new Promise((r) => setTimeout(r, 5))));
      expect(screen.getAllByRole("alert").some((a) => /microphone isn't allowed\. You can type instead\./.test(a.textContent ?? ""))).toBe(true);
      expect(screen.getByRole("button", { name: "Hands-free" }).getAttribute("aria-pressed")).toBe("false");
    } finally {
      speech.uninstall();
    }
  });
});

describe("asking about the board", () => {
  it("pauses the tutor, then asks about the tapped line as a cut-in, with where it came from", async () => {
    first = twoBeatTurn(question());
    reply = () => ok({ student_message: student("Explain this"), instructor_message: sideAnswer({ message_id: first.message_id, beat: 0 }) });
    await start();
    await act(async () => void (await new Promise((r) => setTimeout(r, 400)))); // Board A is written
    fireEvent.click(screen.getByRole("button", { name: "Ask about the board" }));
    expect(screen.getByRole("button", { name: "Continue" })).toBeTruthy(); // the tutor stopped to listen
    fireEvent.click(screen.getByRole("button", { name: "Ask about: Board A" }));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Explain this" })));
    expect(sent()).toEqual([
      expect.objectContaining({
        text: "Explain this",
        board_ref: { message_id: first.message_id, action_id: "wb_001", gesture: "tap", confidence: 1 },
        interruption: { message_id: first.message_id, beat: 0 },
        client_at: expect.any(String),
      }),
    ]);
  });

  it("cancelling lets the tutor carry on", async () => {
    first = twoBeatTurn(question());
    await start();
    fireEvent.click(screen.getByRole("button", { name: "Ask about the board" }));
    expect(screen.getByRole("button", { name: "Continue" })).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Cancel" })));
    expect(screen.getByRole("button", { name: "Wait" })).toBeTruthy();
    expect(sent()).toHaveLength(0);
  });
});

describe("continuing a saved lesson", () => {
  it("opens the session from the link on a device that never saw it, only for its own student", async () => {
    mocks.GET.mockImplementation((path: string) => (path.includes("/sessions/") ? ok(session([first])) : fail(503, "service_unavailable")));
    render(<ClassroomView lesson={LESSON} resumeSessionId="ses_0123456789abcdef" />);
    expect(await screen.findByRole("region", { name: "Your answer" })).toBeTruthy();
    const call = mocks.GET.mock.calls.find(([p]) => String(p).includes("/sessions/{session_id}"));
    expect(call?.[1].params).toEqual({ path: { session_id: "ses_0123456789abcdef" }, query: { student_id: "stu_demo_ali" } });
    expect(window.localStorage.getItem(KEY)).toBe("ses_0123456789abcdef"); // a refresh keeps it
    expect(screen.getByRole("link", { name: "Notes" }).getAttribute("href")).toBe("/student/notes/ses_0123456789abcdef");
    expect(mocks.POST).not.toHaveBeenCalled();
  });
});

describe("subtitles and transcript", () => {
  it("shows the line being said, and the transcript only what has been said so far", async () => {
    await start();
    expect(screen.getByTestId("subtitles").textContent).toContain("Line one of 1.");
    const transcript = screen.getByTestId("transcript");
    expect(transcript.textContent).not.toContain("Over to you 1.");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Next part" })));
    expect(screen.getByTestId("subtitles").textContent).toContain("Over to you 1.");
    expect(screen.getByTestId("subtitles").textContent).not.toContain("Line one of 1.");
    expect(transcript.textContent).toContain("Over to you 1.");
  });

  it("puts subtitles over the bottom of the board on a plain strip of fixed height", async () => {
    await start();
    const strip = screen.getByTestId("subtitles");
    expect(strip.closest("[data-board-root]")).toBeTruthy();
    expect(strip.className).toMatch(/h-\[3\.6rem\]/);
    expect(strip.className).toMatch(/bg-white\/85/);
    expect(strip.className).not.toMatch(/backdrop-blur/);
    expect(strip.querySelector(".line-clamp-2")).toBeTruthy();
  });

  it("stops following while the student reads back, and jumps to live on request", async () => {
    await start();
    const el = screen.getByTestId("transcript");
    Object.defineProperties(el, { scrollHeight: { value: 1000, configurable: true }, clientHeight: { value: 300, configurable: true } });
    const scrollTo = vi.spyOn(el, "scrollTo");
    el.scrollTop = 100;
    fireEvent.scroll(el);
    scrollTo.mockClear();
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Next part" })));
    expect(scrollTo).not.toHaveBeenCalled(); // the tutor moved on, the student was left alone
    fireEvent.click(screen.getByRole("button", { name: /Jump to live/ }));
    expect(scrollTo).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: /Jump to live/ })).toBeNull();
  });

  it("replays from a line in the transcript", async () => {
    await start();
    await skip();
    await act(async () => fireEvent.click(within(screen.getByTestId("transcript")).getByRole("button", { name: "Over to you 1." })));
    expect(screen.getByRole("button", { name: "Wait" })).toBeTruthy();
    expect(screen.getByTestId("subtitles").textContent).toContain("Over to you 1.");
    expect(sent()).toHaveLength(0);
  });
});

describe("split screen for questions", () => {
  it("puts the question beside the board while it waits, then gives the board the full width", async () => {
    reply = () => ok({ student_message: student("B"), instructor_message: tutorMessage(null) });
    await start();
    const stage = screen.getByTestId("lesson-stage");
    const board = document.querySelector("[data-board-root]");
    expect(stage.getAttribute("data-split")).toBe("board"); // presenting: the board has the room
    await skip();
    expect(stage.getAttribute("data-split")).toBe("question");
    const panel = screen.getByRole("region", { name: "Your answer" });
    expect(panel.getAttribute("data-layout")).toBe("panel");
    expect(panel.closest("[data-board-root]")).toBeNull();
    fireEvent.click(within(panel).getByRole("radio", { name: /Mitochondria/ }));
    await act(async () => fireEvent.click(within(panel).getByRole("button", { name: "Check my answer" })));
    expect(sent()).toEqual([expect.objectContaining({ text: "Mitochondria", question_id: "tq_0000000000000001" })]);
    expect(stage.getAttribute("data-split")).toBe("board");
    expect(document.querySelector("[data-board-root]")).toBe(board);
  });
});

describe("full screen", () => {
  it("keeps the board, subtitles, controls, ask box and answers in reach without leaving it", async () => {
    await start();
    const root = screen.getByTestId("classroom");
    const board = document.querySelector("[data-board-root]");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Full screen" })));
    expect(root.getAttribute("data-immersive")).toBe("expanded");
    const controls = screen.getByRole("region", { name: "Lesson controls" });
    for (const name of ["Wait", /Mute the tutor|Turn the tutor's voice on/, "Ask by voice", "Send"]) {
      expect(within(controls).getByRole("button", { name })).toBeTruthy();
    }
    expect(within(controls).getByRole("textbox", { name: "Message the AI instructor" })).toBeTruthy();
    expect(screen.getAllByRole("textbox", { name: "Message the AI instructor" })).toHaveLength(1);
    expect(screen.getByTestId("subtitles")).toBeTruthy();
    await act(async () => fireEvent.click(within(controls).getByRole("button", { name: "Wait" })));
    expect(within(controls).getByRole("button", { name: "Continue" })).toBeTruthy();
    await skip();
    const panel = screen.getByRole("region", { name: "Your answer" });
    fireEvent.click(within(panel).getByRole("radio", { name: /Nucleus/ }));
    await act(async () => fireEvent.click(within(panel).getByRole("button", { name: "Check my answer" })));
    expect(sent()).toEqual([expect.objectContaining({ text: "Nucleus", question_id: "tq_0000000000000001" })]);
    expect(root.getAttribute("data-immersive")).toBe("expanded");
    expect(document.querySelector("[data-board-root]")).toBe(board);
    expect(screen.getByRole("button", { name: "Exit full screen" })).toBeTruthy();
  });

  it("shows a spoken question in the box as it is heard, and sends only when the student does", async () => {
    const speech = installSpeechFakes();
    try {
      await start();
      await act(async () => fireEvent.click(screen.getByRole("button", { name: "Full screen" })));
      const controls = screen.getByRole("region", { name: "Lesson controls" });
      const box = within(controls).getByRole("textbox", { name: "Message the AI instructor" }) as HTMLTextAreaElement;
      await act(async () => fireEvent.click(within(controls).getByRole("button", { name: "Ask by voice" })));
      act(() => FakeRecognition.last.result([["why does the", false]]));
      expect(box.value).toBe("why does the");
      act(() => {
        FakeRecognition.last.result([["why does the nucleus not release energy", true]]);
        FakeRecognition.last.end();
      });
      expect(box.value).toBe("why does the nucleus not release energy");
      await act(async () => void (await new Promise((r) => setTimeout(r, 50))));
      expect(sent()).toHaveLength(0);
      expect(screen.queryByText(/Sending your spoken/)).toBeNull();
      await act(async () => fireEvent.click(within(controls).getByRole("button", { name: "Send" })));
      expect(sent()).toEqual([expect.objectContaining({ text: "why does the nucleus not release energy", input_mode: "voice" })]);
    } finally {
      speech.uninstall();
    }
  });

  it("expands in place without the Fullscreen API, keeps the lesson, and leaves on Escape", async () => {
    await start();
    const root = screen.getByTestId("classroom");
    const board = document.querySelector("[data-board-root]");
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Full screen" })));
    expect(root.getAttribute("data-immersive")).toBe("expanded");
    expect(document.querySelector("[data-board-root]")).toBe(board);
    expect(screen.getByRole("button", { name: "Wait" })).toBeTruthy();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(root.getAttribute("data-immersive")).toBe("off");
    expect(mocks.POST).toHaveBeenCalledTimes(1);
  });
});

describe("your tutor", () => {
  it("shows every character with a preview, remembers the choice, and pauses the lesson", async () => {
    await start();
    fireEvent.click(screen.getByRole("button", { name: "Your tutor" }));
    const dialog = screen.getByRole("dialog", { name: "Your tutor" });
    expect(screen.getByRole("button", { name: "Continue" })).toBeTruthy();
    const characters = within(within(dialog).getByRole("radiogroup", { name: "Choose your character" })).getAllByRole("radio");
    expect(characters).toHaveLength(6);
    fireEvent.click(characters[1]);
    expect(characters[1].getAttribute("aria-checked")).toBe("true");
    expect(window.localStorage.getItem("classroom-tutor-character")).toBe("sage");
    fireEvent.click(within(dialog).getByRole("button", { name: "Think" }));
    expect(screen.getByTestId("character-preview").getAttribute("data-state")).toBe("thinking");
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("starts the lesson with the chosen personality, and changes it during the lesson", async () => {
    window.localStorage.setItem("classroom-tutor-preferences", JSON.stringify({ personality: "playful_savage", intensity: 3 }));
    mocks.PATCH.mockImplementation(() => ok({ custom_instructions_adjusted: false }));
    render(<ClassroomView lesson={LESSON} />);
    await act(async () => void (await new Promise((r) => setTimeout(r, 20))));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Start lesson" })));
    expect(mocks.POST.mock.calls[0][1].body.preferences).toMatchObject({ personality: "playful_savage", intensity: 3 });
    fireEvent.click(screen.getByRole("button", { name: "Your tutor" }));
    fireEvent.click(screen.getByRole("tab", { name: "Personality" }));
    await act(async () => fireEvent.click(screen.getByRole("radio", { name: /Juicy tea/ })));
    expect(mocks.PATCH.mock.calls[0][1].body).toEqual({ student_id: "stu_demo_ali", personality: "juicy_gossip", intensity: 3 });
  });

  it("keeps language school-safe unless an 18+ student opts in", async () => {
    mocks.PATCH.mockImplementation(() => ok({ custom_instructions_adjusted: false }));
    render(<ClassroomView lesson={LESSON} />);
    await act(async () => void (await new Promise((r) => setTimeout(r, 20))));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Start lesson" })));
    expect(mocks.POST.mock.calls[0][1].body.preferences).toMatchObject({ mild_language: false });
    fireEvent.click(screen.getByRole("button", { name: "Your tutor" }));
    fireEvent.click(screen.getByRole("tab", { name: "Personality" }));
    const optIn = screen.getByRole("checkbox", { name: /Allow mild language\s*18\+/ }) as HTMLInputElement;
    expect(optIn.checked).toBe(false);
    await act(async () => fireEvent.click(optIn));
    expect(mocks.PATCH.mock.calls[0][1].body).toEqual({ student_id: "stu_demo_ali", mild_language: true });
  });

  it("says so when a change couldn't be saved, and puts it back", async () => {
    mocks.PATCH.mockImplementation(() => fail(503, "service_unavailable"));
    await start();
    fireEvent.click(screen.getByRole("button", { name: "Your tutor" }));
    fireEvent.click(screen.getByRole("tab", { name: "Teaching" }));
    await act(async () => fireEvent.click(screen.getByRole("radio", { name: /Slower/ })));
    expect(screen.getByRole("alert").textContent).toMatch(/couldn't be saved/);
    expect(screen.getByRole("radio", { name: "Normal (adaptive)" }).getAttribute("aria-checked")).toBe("true");
  });
});

describe("earlier boards", () => {
  it("finds where each board ended", () => {
    const action = (id: string, type = "write_text") => ({ type, action_id: id, text: "x" });
    const message = { ...first, whiteboard_actions: [action("wb_001", "clear"), action("wb_002"), action("wb_003", "clear"), action("wb_004")] } as unknown as ChatMessage;
    expect(boardPages(buildTimeline([message]))).toEqual([2, 4]);
    expect(boardPages([])).toEqual([0]);
  });
});
