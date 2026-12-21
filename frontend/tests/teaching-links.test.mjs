// Unit tests for linking lessons (P08 summaries) to class practice evidence (P15). Run with `npm test`.
// The P15 responses are the shared contract fixtures, i.e. what Kabeer's endpoints will return.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import {
  affectedShare,
  assignHref,
  lessonCoverage,
  practiceSide,
} from "../src/features/teacher/insights/teaching-links.ts";

const fixture = (path) =>
  JSON.parse(readFileSync(new URL(`../../contracts/fixtures/${path}`, import.meta.url), "utf8")).example;

const TOPIC = "topic_simultaneous_linear_equations";
const CONCEPTS = ["concept_sle_elimination", "concept_sle_scaling", "concept_sle_back_substitution"];
const insights = fixture("learning/class_topic_insights.json");
const mathsSummary = fixture("teacher/lesson_summary.json");
const mathsLesson = {
  recording: { recording_id: "rec_9e8d7c6b5a493827", title: "Elimination", topic_id: TOPIC, status: "ready" },
  summary: mathsSummary,
};
// A Computer Science lecture uploaded under the maths topic: P08 linked no maths concept.
const csLesson = {
  recording: { recording_id: "rec_ac4f407fee9943ad", title: "Past Paper", topic_id: TOPIC, status: "ready" },
  summary: { ...mathsSummary, recording_id: "rec_ac4f407fee9943ad",
    topics_covered: [{ label: "Range calculation", concept_id: null, objective_id: null, evidence: mathsSummary.topics_covered[0].evidence }] },
};

describe("lesson coverage", () => {
  it("links a lesson to the concepts its summary cites with evidence", () => {
    const [lesson] = lessonCoverage(TOPIC, [mathsLesson], CONCEPTS);
    assert.deepEqual(Object.keys(lesson.concepts), ["concept_sle_elimination"]);
    assert.equal(lesson.concepts.concept_sle_elimination[0].evidence[0].start_ms, 14500);
    assert.equal(lesson.possibleMismatch, false);
  });

  it("reports a lesson on another subject as a possible topic mismatch, with no links", () => {
    const [lesson] = lessonCoverage(TOPIC, [csLesson], CONCEPTS);
    assert.equal(lesson.possibleMismatch, true);
    assert.deepEqual(lesson.concepts, {});
  });

  it("ignores lessons on other topics, unprocessed lessons and concepts outside the topic", () => {
    const other = { ...mathsLesson, recording: { ...mathsLesson.recording, topic_id: "topic_other" } };
    const unprocessed = { recording: { ...mathsLesson.recording, status: "uploaded" }, summary: null };
    assert.deepEqual(lessonCoverage(TOPIC, [other, unprocessed], CONCEPTS), []);
    const [lesson] = lessonCoverage(TOPIC, [mathsLesson], ["concept_sle_scaling"]);
    assert.equal(lesson.possibleMismatch, true);
  });
});

describe("practice side (P15 class insights)", () => {
  const coverage = lessonCoverage(TOPIC, [mathsLesson, csLesson], CONCEPTS);

  it("uses real insights: counts, affected students and the matching lesson moment", () => {
    const side = practiceSide({ status: "success", data: insights, isSample: false }, coverage);
    assert.equal(side.kind, "real");
    const [focus] = side.focus;
    assert.equal(focus.misconception.misconception_id, "misc_sle_sign_error_negative_term");
    assert.equal(focus.affected, 2);
    assert.equal(focus.studentCount, 3);
    assert.equal(affectedShare(focus.affected, focus.studentCount), 67);
    assert.deepEqual(focus.moments.map((m) => m.recordingId), ["rec_9e8d7c6b5a493827"]); // never the CS lecture
  });

  it("orders misconceptions by how many students they affect", () => {
    const more = { ...insights, misconceptions: [
      { ...insights.misconceptions[0], misconception_id: "misc_sle_partial_scaling", concept_id: "concept_sle_scaling", affected_student_ids: ["stu_demo_ali"], occurrences: 5 },
      ...insights.misconceptions,
    ] };
    const side = practiceSide({ status: "success", data: more, isSample: false }, coverage);
    assert.deepEqual(side.focus.map((f) => f.affected), [2, 1]);
    assert.deepEqual(side.focus[1].moments, []); // no lesson covered scaling: nothing invented
  });

  it("never links sample data, and says so when P15 is unavailable or has no attempts", () => {
    assert.deepEqual(practiceSide({ status: "success", data: insights, isSample: true }, coverage), { kind: "sample" });
    assert.deepEqual(practiceSide({ status: "error" }, coverage), { kind: "unavailable" });
    assert.equal(practiceSide({ status: "loading" }, coverage), null);
    const empty = { ...insights, students_with_attempts: 0, misconceptions: [] };
    assert.deepEqual(practiceSide({ status: "success", data: empty, isSample: false }, coverage), { kind: "no_attempts" });
  });

  it("keeps tutor-only misconceptions visible as revision suggestions", () => {
    const data = { ...insights, students_with_attempts: 0, students_with_tutor_activity: 1 };
    const result = practiceSide({ status: "success", data, isSample: false }, []);
    assert.equal(result.kind, "real");
    assert.equal(result.focus.length, data.misconceptions.length);
    assert.ok(result.focus.length > 0);
  });

  it("handles an empty class without dividing by zero", () => {
    assert.equal(affectedShare(0, 0), 0);
  });
});

describe("assign revision deep link", () => {
  it("preselects topic, students and misconception", () => {
    const href = assignHref(TOPIC, ["stu_demo_ali", "stu_demo_sara"], "misc_sle_sign_error_negative_term");
    const params = new URL(href, "http://x").searchParams;
    assert.equal(params.get("topic"), TOPIC);
    assert.equal(params.get("students"), "stu_demo_ali,stu_demo_sara");
    assert.equal(params.get("misconception"), "misc_sle_sign_error_negative_term");
  });
});
