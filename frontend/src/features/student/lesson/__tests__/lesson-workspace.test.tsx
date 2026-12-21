/**
 * Integration: the lesson workspace shares ONE instructor session between the conversation and
 * the whiteboard. API client mocked at the network boundary.
 */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ChatMessage, Lesson, LessonSession } from "@/lib/api/types";

import { LessonWorkspace } from "../lesson-room";

const mocks = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock("@/lib/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/client")>();
  return { ...actual, api: { GET: mocks.GET, POST: mocks.POST } };
});

const LESSON: Lesson = {
  lesson_id: "lesson_sle_elimination_intro",
  topic_id: "topic_simultaneous_linear_equations",
  title: "Solving simultaneous equations by elimination",
  objective_ids: [],
  concept_ids: [],
  summary: "Add or subtract the equations.",
  worked_examples: [],
};
const SESSION: LessonSession = {
  session_id: "ses_0123456789abcdef",
  student_id: "stu_demo_ali",
  context: { topic_id: LESSON.topic_id, lesson_id: LESSON.lesson_id },
  status: "active",
  messages: [],
  created_at: "2026-11-18T09:00:00Z",
};
const ok = <T,>(data: T, status = 200) =>
  Promise.resolve({ data, error: undefined, response: new Response(null, { status }) });

let n = 0;
function msg(role: "student" | "instructor", text: string, actions: unknown[] = []): ChatMessage {
  n += 1;
  return {
    message_id: `msg_${String(n).padStart(16, "0")}`,
    session_id: SESSION.session_id,
    role,
    text,
    input_mode: role === "student" ? "text" : null,
    speech_text: role === "instructor" ? text : null,
    whiteboard_actions: actions as ChatMessage["whiteboard_actions"],
    created_at: "2026-11-18T09:00:01Z",
  };
}

const ACTIONS = [
  { type: "write_math", action_id: "wb_001", latex: "2x + y = 10", label: "Equation 1" },
  { type: "write_math", action_id: "wb_002", latex: "x - y = 2", label: "Equation 2" },
  { type: "highlight", action_id: "wb_003", target_action_id: "wb_001", color: "yellow", note: "+y" },
];

const rows = () => document.querySelectorAll("[data-key]");

beforeEach(() => {
  n = 0;
  mocks.GET.mockReset();
  mocks.POST.mockReset();
  mocks.POST.mockImplementation((path: string, init: { body: { text: string } }) => {
    if (path === "/api/v1/instructor/sessions") return ok(SESSION, 201);
    return ok({
      student_message: msg("student", init.body.text),
      instructor_message: msg("instructor", "Let's eliminate y.", ACTIONS),
    });
  });
});

describe("lesson workspace (shared session)", () => {
  it("a real reply's whiteboard actions appear on the board, one step at a time", async () => {
    render(<LessonWorkspace lesson={LESSON} />);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Start lesson" })));
    fireEvent.change(screen.getByLabelText("Message the AI instructor"), {
      target: { value: "Teach me elimination step by step" },
    });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Send" })));

    expect(await within(await screen.findByTestId("transcript")).findByText("Let's eliminate y.")).toBeTruthy();
    expect(mocks.POST.mock.calls.filter(([p]) => String(p).endsWith("/messages"))).toHaveLength(1);
    expect(rows()).toHaveLength(1);
    expect(screen.getByText("Equation 1")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Show all" }));
    expect(rows()).toHaveLength(2);
    expect(rows()[0].getAttribute("data-highlight")).toBe("yellow");
    expect(screen.getByRole("button", { name: /3 steps on the board/ })).toBeTruthy();
  });

  it("a restored session rebuilds the whole board from its stored messages", async () => {
    const history = [msg("student", "Teach me"), msg("instructor", "Here you go.", ACTIONS)];
    window.localStorage.setItem(
      `aiee.instructor-session:stu_demo_ali:${LESSON.topic_id}:${LESSON.lesson_id}`,
      SESSION.session_id,
    );
    mocks.GET.mockImplementation(() => ok({ ...SESSION, messages: history }));
    render(<LessonWorkspace lesson={LESSON} />);
    expect(await within(await screen.findByTestId("transcript")).findByText("Here you go.")).toBeTruthy();
    expect(rows()).toHaveLength(2);
    expect(rows()[0].getAttribute("data-highlight")).toBe("yellow");
  });

  it("Start over gives a clean board for the new session", async () => {
    const history = [msg("student", "Teach me"), msg("instructor", "Here you go.", ACTIONS)];
    window.localStorage.setItem(
      `aiee.instructor-session:stu_demo_ali:${LESSON.topic_id}:${LESSON.lesson_id}`,
      SESSION.session_id,
    );
    mocks.GET.mockImplementation(() => ok({ ...SESSION, messages: history }));
    render(<LessonWorkspace lesson={LESSON} />);
    await within(await screen.findByTestId("transcript")).findByText("Here you go.");
    fireEvent.click(screen.getByRole("button", { name: "Start over" }));
    expect(rows()).toHaveLength(0);
    expect(screen.getByRole("button", { name: "Start lesson" })).toBeTruthy();
  });
});
