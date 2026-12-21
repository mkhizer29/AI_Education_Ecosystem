/**
 * FYP-27 in the browser: continue a saved lesson, read its revision notebook, keep your own notes.
 * API mocked at the network boundary.
 */
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { LessonReview, SavedLesson } from "@/lib/api/types";

import { ContinueLearning } from "../continue-learning";
import { MyNotesBox, NotebookPage } from "../notebook-page";
import { notebookMarkdown, whenText } from "../saved-lessons";

const mocks = vi.hoisted(() => ({ GET: vi.fn(), PUT: vi.fn() }));
vi.mock("@/lib/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/client")>();
  return { ...actual, api: { GET: mocks.GET, PUT: mocks.PUT } };
});

const ok = <T,>(data: T) => Promise.resolve({ data, error: undefined, response: new Response(null, { status: 200 }) });
const fail = (status: number, code: string) =>
  Promise.resolve({ data: undefined, error: { error: { code, message: "Problem", details: {} } }, response: new Response(null, { status }) });

const SID = "ses_0123456789abcdef";
const LESSON: SavedLesson = {
  session_id: SID,
  topic_id: "topic_cell_structure",
  topic_name: "Cell structure",
  lesson_id: "lesson_cell_nucleus_mitochondria",
  title: "The nucleus and mitochondria",
  status: "in_progress",
  progress: { parts_done: 1, parts_total: 3, percent: 33 },
  resume_at: "Part 2 of 3, More energy, more mitochondria: your answer to “Which cell…”",
  has_my_notes: true,
  started_at: "2026-12-21T09:00:00Z",
  last_active_at: "2026-12-21T09:30:00Z",
};
const REVIEW: LessonReview = {
  session_id: SID,
  student_id: "stu_demo_ali",
  topic_id: "topic_cell_structure",
  topic_name: "Cell structure",
  lesson_id: "lesson_cell_nucleus_mitochondria",
  title: "The nucleus and mitochondria",
  status: "in_progress",
  started_at: "2026-12-21T09:00:00Z",
  last_active_at: "2026-12-21T09:30:00Z",
  plan: null,
  notes: [
    { heading: "Today's lesson", points: ["1. Inside an animal cell", "2. More energy, more mitochondria"] },
    { heading: "Inside an animal cell", points: ["Nucleus: contains DNA (genetic material) and controls the cell"] },
  ],
  summary: {
    mastered: ["Inside an animal cell"],
    to_revisit: [],
    questions_answered: 3,
    correct_answers: 2,
    corrections: [
      {
        part: "Inside an animal cell",
        question: "A cell needs more energy for movement. Which organelle helps, and why?",
        your_answer: "the nucleus",
        verdict: "incorrect",
        feedback: "Controlling the cell isn't the same as releasing energy for it.",
        misconception: "Nucleus supplies energy",
        solution: "The mitochondria. Aerobic respiration happens in them.",
      },
      {
        part: "More energy, more mitochondria",
        question: "Which cell has the most mitochondria?",
        your_answer: "fat cell",
        verdict: "incorrect",
        feedback: "Fat cells aren't very active.",
        misconception: null,
        solution: null,
      },
    ],
  },
  transcript: [
    { role: "instructor", text: "Hey Ali!", input_mode: null, at: "2026-12-21T09:00:00Z" },
    { role: "student", text: "the nucleus", input_mode: "voice", at: "2026-12-21T09:01:00Z" },
  ],
  my_notes: "Nucleus = control",
  my_notes_updated_at: "2026-12-21T09:20:00Z",
};

beforeEach(() => {
  mocks.GET.mockReset();
  mocks.PUT.mockReset();
  window.localStorage.clear();
});
afterEach(() => vi.useRealTimers());

describe("continue learning", () => {
  it("lists saved lessons with progress, a Resume link to the exact session and the notes", async () => {
    mocks.GET.mockImplementation(() => ok({ student_id: "stu_demo_ali", lessons: [LESSON] }));
    render(<ContinueLearning studentId="stu_demo_ali" />);
    const section = await screen.findByRole("region", { name: "Continue learning" });
    const card = within(section).getAllByRole("listitem")[0];
    expect(card.textContent).toMatch(/The nucleus and mitochondria/);
    expect(card.textContent).toMatch(/Part 2 of 3/);
    expect(within(card).getByLabelText("1 of 3 parts done")).toBeTruthy();
    expect(within(card).getByRole("link", { name: /Resume/ }).getAttribute("href")).toBe(
      `/student/lesson/lesson_cell_nucleus_mitochondria?session=${SID}`,
    );
    expect(within(card).getByRole("link", { name: /Revision notes/ }).getAttribute("href")).toBe(`/student/notes/${SID}`);
  });

  it("shows one card per lesson, with earlier sessions' notes tucked away", async () => {
    const older = { ...LESSON, session_id: "ses_00000000000000aa", last_active_at: "2026-12-20T09:00:00Z", has_my_notes: false };
    mocks.GET.mockImplementation(() => ok({ student_id: "stu_demo_ali", lessons: [LESSON, older] }));
    render(<ContinueLearning studentId="stu_demo_ali" />);
    const section = await screen.findByRole("region", { name: "Continue learning" });
    const cards = within(section).getAllByRole("listitem").filter((li) => li.querySelector("h3"));
    expect(cards).toHaveLength(1);
    expect(within(cards[0]).getByText("1 earlier session")).toBeTruthy();
    expect(within(cards[0]).getByRole("link", { name: /Notes from/ }).getAttribute("href")).toBe("/student/notes/ses_00000000000000aa");
  });

  it("stays out of the way until there is a lesson to continue", async () => {
    mocks.GET.mockImplementation(() => ok({ student_id: "stu_demo_ali", lessons: [] }));
    const { container } = render(<ContinueLearning studentId="stu_demo_ali" />);
    await act(async () => void (await Promise.resolve()));
    expect(container.textContent).toBe("");
  });
});

describe("revision notebook", () => {
  it("shows the board notes, how it went and the mistakes fixed, never spoiling an open question", async () => {
    mocks.GET.mockImplementation(() => ok(REVIEW));
    render(<NotebookPage sessionId={SID} studentId="stu_demo_ali" />);
    expect(await screen.findByRole("heading", { name: "The nucleus and mitochondria" })).toBeTruthy();
    expect(mocks.GET.mock.calls[0][1].params).toEqual({ path: { session_id: SID }, query: { student_id: "stu_demo_ali" } });
    expect(screen.getByRole("heading", { name: "Inside an animal cell" })).toBeTruthy();
    expect(screen.getByText("Nucleus: contains DNA (genetic material) and controls the cell")).toBeTruthy();
    expect(screen.getByText("2 of 3 answers right.")).toBeTruthy();
    const mistakes = screen.getAllByRole("listitem").filter((li) => li.textContent?.includes("You said:"));
    expect(mistakes[0].textContent).toMatch(/The right idea:.*The mitochondria/);
    expect(mistakes[1].textContent).toMatch(/still working on this one/);
    expect(screen.getByRole("link", { name: "Resume the lesson" }).getAttribute("href")).toContain(`session=${SID}`);
    expect(screen.getByText(/Full transcript \(2 messages\)/)).toBeTruthy();
  });

  it("says plainly when the notes aren't yours or don't exist", async () => {
    mocks.GET.mockImplementation(() => fail(404, "not_found"));
    render(<NotebookPage sessionId={SID} studentId="stu_demo_ali" />);
    expect(await screen.findByText("These notes aren't available")).toBeTruthy();
  });

  it("downloads as Markdown with the notes, the fixed mistakes and my notes", () => {
    const md = notebookMarkdown(REVIEW);
    expect(md).toMatch(/^# The nucleus and mitochondria\n/);
    expect(md).toContain("## Inside an animal cell\n\n- Nucleus: contains DNA (genetic material) and controls the cell");
    expect(md).toContain("- Right idea: The mitochondria. Aerobic respiration happens in them.");
    expect(md).not.toContain("Right idea: null");
    expect(md).toContain("## My notes\n\nNucleus = control");
  });

  it("reads times kindly", () => {
    const now = new Date("2026-12-21T12:00:00Z");
    expect(whenText("2026-12-21T11:59:40Z", now)).toBe("just now");
    expect(whenText("2026-12-21T09:00:00Z", now)).toBe("3 hours ago");
    expect(whenText("2026-12-20T10:00:00Z", now)).toBe("yesterday");
  });
});

describe("my notes", () => {
  it("saves after a pause in typing, and says when", async () => {
    vi.useFakeTimers();
    mocks.PUT.mockImplementation(() => ok({ session_id: SID, text: "Nucleus = control!", updated_at: "2026-12-21T10:00:00Z" }));
    render(<MyNotesBox sessionId={SID} studentId="stu_demo_ali" initial="Nucleus = control" />);
    fireEvent.change(screen.getByLabelText("My notes for this lesson"), { target: { value: "Nucleus = control!" } });
    expect(mocks.PUT).not.toHaveBeenCalled();
    await act(async () => void vi.advanceTimersByTime(1000));
    expect(mocks.PUT).toHaveBeenCalledTimes(1);
    expect(mocks.PUT.mock.calls[0][1].body).toEqual({ student_id: "stu_demo_ali", text: "Nucleus = control!" });
    expect(screen.getByRole("status").textContent).toMatch(/Saved/);
    expect(window.localStorage.getItem(`aiee.my-notes:stu_demo_ali:${SID}`)).toBeNull();
  });

  it("keeps what was typed on this device when saving fails, and tries again on request", async () => {
    vi.useFakeTimers();
    mocks.PUT.mockImplementation(() => fail(503, "service_unavailable"));
    render(<MyNotesBox sessionId={SID} studentId="stu_demo_ali" initial="" />);
    fireEvent.change(screen.getByLabelText("My notes for this lesson"), { target: { value: "ATP is energy" } });
    await act(async () => void vi.advanceTimersByTime(1000));
    expect(screen.getByRole("status").textContent).toMatch(/Not saved yet\. Kept on this device\./);
    expect(window.localStorage.getItem(`aiee.my-notes:stu_demo_ali:${SID}`)).toBe("ATP is energy");
    mocks.PUT.mockImplementation(() => ok({ session_id: SID, text: "ATP is energy", updated_at: "2026-12-21T10:00:00Z" }));
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Try again" })));
    expect(screen.getByRole("status").textContent).toMatch(/Saved/);
  });

  it("brings back notes left unsaved in this browser and saves them", async () => {
    vi.useFakeTimers();
    window.localStorage.setItem(`aiee.my-notes:stu_demo_ali:${SID}`, "typed offline");
    mocks.PUT.mockImplementation(() => ok({ session_id: SID, text: "typed offline", updated_at: "2026-12-21T10:00:00Z" }));
    render(<MyNotesBox sessionId={SID} studentId="stu_demo_ali" initial="old" />);
    await act(async () => void vi.advanceTimersByTime(10));
    expect((screen.getByLabelText("My notes for this lesson") as HTMLTextAreaElement).value).toBe("typed offline");
    expect(mocks.PUT).toHaveBeenCalledTimes(1);
  });
});
