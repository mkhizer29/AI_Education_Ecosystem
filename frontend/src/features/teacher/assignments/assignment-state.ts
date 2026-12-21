/**
 * Targeted revision assignment rules (P10 teacher side of P15). Pure functions, unit-tested with
 * `node --test`. Assignments are only ever created by P15's POST /assignments after the teacher
 * reviews and confirms them; nothing here saves anything.
 */
import type { AssignmentTarget, CreateRevisionAssignmentRequest } from "@/lib/api/types";

export const NOTE_LIMIT = 1000;

export type Prefill = { studentIds: string[]; misconceptionId: string; topicId: string | null };

/**
 * Read deep links such as `/teacher/assignments?students=a,b&misconception=misc_x&topic=topic_y`
 * (the older form without `topic` still works). Malformed IDs are ignored.
 */
export function parsePrefill(params: { get(name: string): string | null }): Prefill {
  const studentIds = [
    ...new Set((params.get("students") ?? "").split(",").map((s) => s.trim()).filter((id) => /^stu_[a-z0-9_]+$/.test(id))),
  ];
  const misconception = params.get("misconception") ?? "";
  const topic = params.get("topic") ?? "";
  return {
    studentIds,
    misconceptionId: /^misc_[a-z0-9_]+$/.test(misconception) ? misconception : "",
    topicId: /^topic_[a-z0-9_]+$/.test(topic) ? topic : null,
  };
}

export type AssignmentDraft = {
  teacherId: string;
  classId: string;
  topicId: string;
  studentIds: string[];
  targetType: AssignmentTarget["type"];
  questionIds: string[];
  lessonId: string;
  focusMisconceptionId: string;
  note: string;
};

/** What the form knows about the real roster and curriculum (null = still loading). */
export type AssignmentContext = {
  rosterIds: string[] | null;
  questionIds: string[] | null;
  lessonIds: string[] | null;
  misconceptionIds: string[] | null;
};

export type AssignmentErrors = Partial<Record<"students" | "questions" | "lesson" | "focus" | "note", string>>;

export function validateAssignment(draft: AssignmentDraft, ctx: AssignmentContext): AssignmentErrors {
  const e: AssignmentErrors = {};
  if (draft.studentIds.length === 0) e.students = "Select at least one student.";
  else if (ctx.rosterIds && draft.studentIds.some((id) => !ctx.rosterIds?.includes(id)))
    e.students = "Some selected students aren't in this class.";
  if (draft.targetType === "practice") {
    if (draft.questionIds.length === 0) e.questions = "Choose at least one practice question.";
    else if (ctx.questionIds && draft.questionIds.some((id) => !ctx.questionIds?.includes(id)))
      e.questions = "Some questions don't belong to this topic.";
  } else if (!draft.lessonId) e.lesson = "Choose a revision lesson.";
  else if (ctx.lessonIds && !ctx.lessonIds.includes(draft.lessonId)) e.lesson = "That lesson doesn't belong to this topic.";
  if (draft.focusMisconceptionId && ctx.misconceptionIds && !ctx.misconceptionIds.includes(draft.focusMisconceptionId))
    e.focus = "This misconception isn't part of the selected topic. Choose another or no focus.";
  if (draft.note.length > NOTE_LIMIT) e.note = `Keep instructions under ${NOTE_LIMIT} characters.`;
  return e;
}

/** Exactly the P15 contract body. */
export function buildRequest(draft: AssignmentDraft): CreateRevisionAssignmentRequest {
  const note = draft.note.trim();
  return {
    teacher_id: draft.teacherId,
    class_id: draft.classId,
    student_ids: draft.studentIds,
    topic_id: draft.topicId,
    target:
      draft.targetType === "practice"
        ? { type: "practice", question_ids: draft.questionIds, lesson_id: null }
        : { type: "lesson", question_ids: [], lesson_id: draft.lessonId || null },
    focus_misconception_id: draft.focusMisconceptionId || null,
    note: note ? note : null,
  };
}

/** Prefilled students that are really in the roster (others are dropped, never invented). */
export function knownStudents(prefilled: string[], rosterIds: string[]): string[] {
  return prefilled.filter((id) => rosterIds.includes(id));
}
