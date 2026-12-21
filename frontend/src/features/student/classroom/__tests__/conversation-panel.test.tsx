/**
 * Integration: ConversationPanel + useLessonSession + voice hooks, with the API client mocked
 * at the network boundary and the browser speech APIs replaced by fakes.
 */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ChatMessage, LessonSession } from "@/lib/api/types";

import { FakeRecognition, installSpeechFakes } from "../../voice/__tests__/fakes";
import { ConversationPanel } from "../conversation-panel";

const mocks = vi.hoisted(() => ({ GET: vi.fn(), POST: vi.fn() }));
vi.mock("@/lib/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/client")>();
  return { ...actual, api: { GET: mocks.GET, POST: mocks.POST } };
});

const CONTEXT = { topic_id: "topic_simultaneous_linear_equations", lesson_id: "lesson_sle_elimination_intro" };
const SESSION: LessonSession = {
  session_id: "ses_0123456789abcdef",
  student_id: "stu_demo_ali",
  context: CONTEXT,
  status: "active",
  messages: [],
  created_at: "2026-11-18T09:00:00Z",
};

let counter = 0;
function message(role: "student" | "instructor", text: string, extra: Partial<ChatMessage> = {}): ChatMessage {
  counter += 1;
  return {
    message_id: `msg_${String(counter).padStart(16, "0")}`,
    session_id: SESSION.session_id,
    role,
    text,
    input_mode: role === "student" ? "text" : null,
    speech_text: role === "instructor" ? `Spoken: ${text.replace(/\$/g, "")}` : null,
    whiteboard_actions: [],
    created_at: "2026-11-18T09:00:01Z",
    ...extra,
  };
}

function ok<T>(data: T, status = 200) {
  return Promise.resolve({ data, error: undefined, response: new Response(null, { status }) });
}

/** Message endpoint answers with the student's text echoed back plus an instructor reply. */
function answerMessages() {
  mocks.POST.mockImplementation((path: string, init: { body: { text: string; input_mode: string } }) => {
    if (path === "/api/v1/instructor/sessions") return ok(SESSION, 201);
    const { text, input_mode } = init.body;
    return ok({
      student_message: message("student", text, { input_mode: input_mode as "text" | "voice" }),
      instructor_message: message("instructor", `Answer to: $${text}$`),
    });
  });
}

function messageCalls() {
  return mocks.POST.mock.calls.filter(([path]) => String(path).endsWith("/messages"));
}

async function renderStarted() {
  const view = render(<ConversationPanel studentId="stu_demo_ali" context={CONTEXT} lessonTitle="Elimination" />);
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Start lesson" }));
  });
  await screen.findByText(/Your session has started/);
  return view;
}

const box = () => screen.getByLabelText("Message the AI instructor") as HTMLTextAreaElement;

let speech: ReturnType<typeof installSpeechFakes>;

beforeEach(() => {
  counter = 0;
  mocks.GET.mockReset();
  mocks.POST.mockReset();
  answerMessages();
});

afterEach(() => {
  speech?.uninstall();
  vi.useRealTimers();
});

describe("typed chat (P02 behaviour kept)", () => {
  it("sends typed questions with input_mode 'text' and shows the reply", async () => {
    speech = installSpeechFakes();
    await renderStarted();
    fireEvent.change(box(), { target: { value: "What is elimination?" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Send" }));
    });
    expect(await screen.findByText(/Answer to:/)).toBeTruthy();
    expect(messageCalls()).toHaveLength(1);
    expect(messageCalls()[0][1].body).toEqual({
      student_id: "stu_demo_ali",
      text: "What is elimination?",
      input_mode: "text",
      client_at: expect.any(String),
    });
    expect(box().value).toBe("");
  });
});

describe("voice input", () => {
  it("sends a spoken question once, as input_mode 'voice', in the same session", async () => {
    speech = installSpeechFakes();
    await renderStarted();

    fireEvent.click(screen.getByRole("button", { name: "Ask by voice" }));
    const rec = FakeRecognition.last;
    expect(screen.getByText(/Listening…/)).toBeTruthy();

    act(() => rec.result([["Can you explain", false]]));
    expect(screen.getByText("“Can you explain”")).toBeTruthy();
    act(() => {
      rec.result([["Can you explain elimination?", true]]);
      rec.end();
      rec.end();
    });
    expect(box().value).toBe("Can you explain elimination?");
    expect(screen.getByText(/Sending your spoken question/)).toBeTruthy();

    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Send now" }));
    });
    await screen.findByText(/Answer to:/);
    // Clicking again after it was sent must not send a duplicate.
    expect(screen.queryByRole("button", { name: "Send now" })).toBeNull();

    expect(messageCalls()).toHaveLength(1);
    expect(messageCalls()[0][0]).toBe("/api/v1/instructor/sessions/{session_id}/messages");
    expect(messageCalls()[0][1].params.path.session_id).toBe(SESSION.session_id);
    expect(messageCalls()[0][1].body).toMatchObject({
      text: "Can you explain elimination?",
      input_mode: "voice",
    });
    expect(screen.getByText("Spoken")).toBeTruthy();
  });

  it("auto-sends after the countdown, and typing cancels the countdown", async () => {
    speech = installSpeechFakes();
    await renderStarted();
    vi.useFakeTimers();

    fireEvent.click(screen.getByRole("button", { name: "Ask by voice" }));
    act(() => {
      FakeRecognition.last.result([["first question", true]]);
      FakeRecognition.last.end();
    });
    fireEvent.change(box(), { target: { value: "first question, edited" } });
    await act(async () => {
      vi.advanceTimersByTime(5000);
    });
    expect(messageCalls()).toHaveLength(0); // edited -> waits for the student

    fireEvent.change(box(), { target: { value: "" } });
    fireEvent.click(screen.getByRole("button", { name: "Ask by voice" }));
    act(() => {
      FakeRecognition.last.result([["second question", true]]);
      FakeRecognition.last.end();
    });
    await act(async () => {
      vi.advanceTimersByTime(3000);
    });
    expect(messageCalls()).toHaveLength(1);
    expect(messageCalls()[0][1].body).toMatchObject({ text: "second question", input_mode: "voice" });
  });

  it("switches between typing and speaking within one conversation", async () => {
    speech = installSpeechFakes();
    await renderStarted();
    fireEvent.change(box(), { target: { value: "typed one" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Send" }));
    });
    await screen.findByText(/Answer to:/);

    fireEvent.click(screen.getByRole("button", { name: "Ask by voice" }));
    act(() => {
      FakeRecognition.last.result([["spoken two", true]]);
      FakeRecognition.last.end();
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Send now" }));
    });
    const modes = messageCalls().map(([, init]) => init.body.input_mode);
    expect(modes).toEqual(["text", "voice"]);
    expect(new Set(messageCalls().map(([, init]) => init.params.path.session_id)).size).toBe(1);
    expect(screen.getAllByRole("listitem").filter((li) => li.textContent?.includes("Answer to"))).toHaveLength(2);
  });

  it("shows a clear message when the microphone is blocked and keeps the typed draft", async () => {
    speech = installSpeechFakes();
    await renderStarted();
    fireEvent.change(box(), { target: { value: "my half-typed question" } });
    fireEvent.click(screen.getByRole("button", { name: "Ask by voice" }));
    act(() => {
      FakeRecognition.last.error("not-allowed");
      FakeRecognition.last.end();
    });
    expect(screen.getByRole("alert").textContent).toMatch(/Microphone access is blocked/);
    expect(box().value).toBe("my half-typed question");
    expect(messageCalls()).toHaveLength(0);
  });

  it("explains when nothing was heard and sends nothing", async () => {
    speech = installSpeechFakes();
    await renderStarted();
    fireEvent.click(screen.getByRole("button", { name: "Ask by voice" }));
    act(() => FakeRecognition.last.end());
    expect(screen.getByRole("alert").textContent).toMatch(/No speech was detected/);
    expect(messageCalls()).toHaveLength(0);
  });

  it("keeps typed chat working when the browser has no speech recognition", async () => {
    speech = installSpeechFakes({ recognition: false });
    await renderStarted();
    const mic = screen.getByRole("button", { name: "Ask by voice" }) as HTMLButtonElement;
    expect(mic.disabled).toBe(true);
    expect(screen.getByText(/Voice input isn't available in this browser/)).toBeTruthy();
    fireEvent.change(box(), { target: { value: "typed instead" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Send" }));
    });
    expect(messageCalls()).toHaveLength(1);
  });

  it("stops listening when the panel unmounts (lesson change)", async () => {
    speech = installSpeechFakes();
    const view = await renderStarted();
    fireEvent.click(screen.getByRole("button", { name: "Ask by voice" }));
    const rec = FakeRecognition.last;
    view.unmount();
    expect(rec.abortCalls).toBe(1);
  });
});

describe("spoken replies", () => {
  it("reads new replies from speech_text when read-aloud is on, and can stop", async () => {
    speech = installSpeechFakes();
    window.localStorage.setItem("aiee.read-aloud", "on");
    await renderStarted();
    fireEvent.change(box(), { target: { value: "x + y = 10" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Send" }));
    });
    await screen.findByText(/Answer to:/);
    const spoken = speech.synth.spoken.map((u) => u.text).join(" ");
    expect(spoken).toBe("Spoken: Answer to: x + y = 10");
    expect(spoken).not.toContain("$");
    expect(screen.getByText(/Reading the reply aloud/)).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Stop audio" }));
    expect(screen.queryByText(/Reading the reply aloud/)).toBeNull();
  });

  it("stays silent when read-aloud is off, but a reply can be played on demand", async () => {
    speech = installSpeechFakes();
    await renderStarted();
    fireEvent.change(box(), { target: { value: "hello" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Send" }));
    });
    await screen.findByText(/Answer to:/);
    expect(speech.synth.spoken).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: "Read this reply aloud" }));
    expect(speech.synth.spoken).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Stop reading this reply" })).toBeTruthy();
  });

  it("stops playback before listening, so the instructor's voice isn't recorded", async () => {
    speech = installSpeechFakes();
    await renderStarted();
    fireEvent.change(box(), { target: { value: "hello" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Send" }));
    });
    await screen.findByText(/Answer to:/);
    fireEvent.click(screen.getByRole("button", { name: "Read this reply aloud" }));
    const cancels = speech.synth.cancelCalls;
    fireEvent.click(screen.getByRole("button", { name: "Ask by voice" }));
    expect(speech.synth.cancelCalls).toBeGreaterThan(cancels);
    expect(screen.queryByText(/Reading the reply aloud/)).toBeNull();
  });

  it("shows a visible message when playback fails", async () => {
    speech = installSpeechFakes();
    await renderStarted();
    fireEvent.change(box(), { target: { value: "hello" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Send" }));
    });
    await screen.findByText(/Answer to:/);
    fireEvent.click(screen.getByRole("button", { name: "Read this reply aloud" }));
    act(() => speech.synth.spoken[0].onerror?.({ error: "audio-busy" }));
    expect(screen.getByRole("alert").textContent).toMatch(/couldn't be played aloud/);
  });

  it("the read-aloud switch is disabled without speech synthesis", async () => {
    speech = installSpeechFakes({ synthesis: false });
    await renderStarted();
    const toggle = screen.getByRole("switch") as HTMLButtonElement;
    expect(toggle.disabled).toBe(true);
  });
});

