// Unit tests for the targeted revision form rules (P10 → P15 POST /assignments). Run with `npm test`.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import {
  buildRequest,
  knownStudents,
  NOTE_LIMIT,
  parsePrefill,
  validateAssignment,
} from "../src/features/teacher/assignments/assignment-state.ts";

const contractExample = JSON.parse(
  readFileSync(new URL("../../contracts/fixtures/learning/create_assignment_request.json", import.meta.url), "utf8"),
).example;

const ROSTER = ["stu_demo_ali", "stu_demo_sara", "stu_demo_hamza"];
const ctx = {
  rosterIds: ROSTER,
  questionIds: ["q_sle_001", "q_sle_002"],
  lessonIds: ["lesson_sle_elimination_intro"],
  misconceptionIds: ["misc_sle_sign_error_negative_term", "misc_sle_partial_scaling"],
};
const draft = {
  teacherId: "tch_demo_khan",
  classId: "cls_demo_grade10",
  topicId: "topic_simultaneous_linear_equations",
  studentIds: ["stu_demo_ali", "stu_demo_sara"],
  targetType: "practice",
  questionIds: ["q_sle_001"],
  lessonId: "lesson_sle_elimination_intro",
  focusMisconceptionId: "misc_sle_sign_error_negative_term",
  note: "  Watch the signs.  ",
};

describe("deep-link prefill", () => {
  it("reads topic, students and misconception from the URL", () => {
    const params = new URLSearchParams(
      "topic=topic_simultaneous_linear_equations&students=stu_demo_ali,stu_demo_sara&misconception=misc_sle_sign_error_negative_term",
    );
    assert.deepEqual(parsePrefill(params), {
      studentIds: ["stu_demo_ali", "stu_demo_sara"],
      misconceptionId: "misc_sle_sign_error_negative_term",
      topicId: "topic_simultaneous_linear_equations",
    });
  });

  it("keeps the older links (no topic) working and ignores malformed IDs", () => {
    const params = new URLSearchParams("students=stu_demo_ali,,bad-id,stu_demo_ali&misconception=<x>");
    assert.deepEqual(parsePrefill(params), { studentIds: ["stu_demo_ali"], misconceptionId: "", topicId: null });
  });

  it("only keeps prefilled students that are really in the roster", () => {
    assert.deepEqual(knownStudents(["stu_demo_ali", "stu_ghost"], ROSTER), ["stu_demo_ali"]);
  });
});

describe("validation", () => {
  it("accepts a complete practice assignment", () => {
    assert.deepEqual(validateAssignment(draft, ctx), {});
  });

  it("requires students and a target", () => {
    const e = validateAssignment({ ...draft, studentIds: [], questionIds: [] }, ctx);
    assert.ok(e.students && e.questions);
    const lesson = validateAssignment({ ...draft, targetType: "lesson", lessonId: "" }, ctx);
    assert.ok(lesson.lesson);
  });

  it("rejects IDs that aren't in the real roster or curriculum", () => {
    assert.ok(validateAssignment({ ...draft, studentIds: ["stu_ghost"] }, ctx).students);
    assert.ok(validateAssignment({ ...draft, questionIds: ["q_made_up"] }, ctx).questions);
    assert.ok(validateAssignment({ ...draft, targetType: "lesson", lessonId: "lesson_made_up" }, ctx).lesson);
    assert.ok(validateAssignment({ ...draft, focusMisconceptionId: "misc_other_topic" }, ctx).focus);
  });

  it("limits the note to the contract's 1000 characters", () => {
    assert.equal(NOTE_LIMIT, 1000);
    assert.ok(validateAssignment({ ...draft, note: "x".repeat(1001) }, ctx).note);
  });
});

describe("request body", () => {
  it("matches the P15 CreateRevisionAssignmentRequest contract", () => {
    const body = buildRequest(draft);
    assert.deepEqual(Object.keys(body).sort(), Object.keys(contractExample).sort());
    assert.deepEqual(body.target, { type: "practice", question_ids: ["q_sle_001"], lesson_id: null });
    assert.equal(body.note, "Watch the signs.");
    assert.equal(buildRequest({ ...draft, note: "   ", focusMisconceptionId: "" }).note, null);
  });

  it("sends a lesson target without questions", () => {
    const body = buildRequest({ ...draft, targetType: "lesson" });
    assert.deepEqual(body.target, { type: "lesson", question_ids: [], lesson_id: "lesson_sle_elimination_intro" });
  });
});
