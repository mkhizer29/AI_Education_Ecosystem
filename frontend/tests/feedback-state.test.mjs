// Unit tests for the P10 Feedback tab rules. Run with `npm test`.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import {
  feedbackStage,
  generateFailureHint,
  splitFeedback,
  topicMismatch,
} from "../src/features/teacher/analysis/feedback-state.ts";

const fixture = JSON.parse(
  readFileSync(new URL("../../contracts/fixtures/teacher/teaching_feedback.json", import.meta.url), "utf8"),
).example;

const conflict = (reason) => ({ status: "error", problem: { kind: "conflict", status: 409, title: "", message: "", reason } });
const idle = { status: "idle" };

describe("feedback stage", () => {
  it("requires a processed recording first", () => {
    for (const status of ["uploaded", "transcribing", "summarizing", "failed"]) {
      assert.deepEqual(feedbackStage(status, idle, idle), { stage: "processing_required" });
    }
    assert.equal(feedbackStage("ready", conflict("not_ready"), idle).stage, "processing_required");
  });

  it("offers Generate when nothing is stored, and shows stored feedback without generating", () => {
    assert.equal(feedbackStage("ready", conflict("feedback_not_generated"), idle).stage, "not_generated");
    const ready = feedbackStage("ready", { status: "success", data: fixture, isSample: false }, idle);
    assert.equal(ready.stage, "ready");
    assert.equal(ready.feedback, fixture);
    assert.equal(ready.isSample, false);
  });

  it("shows a loading state while reading, and a generating state while the AI request runs", () => {
    assert.equal(feedbackStage("ready", { status: "loading" }, idle).stage, "loading");
    assert.deepEqual(feedbackStage("ready", conflict("feedback_not_generated"), { status: "pending" }), {
      stage: "generating",
      byThisPage: true,
    });
    assert.deepEqual(feedbackStage("ready", conflict("feedback_generating"), idle), {
      stage: "generating",
      byThisPage: false,
    });
  });

  it("waits for another tab's generation instead of showing an error", () => {
    const already = { status: "error", problem: { kind: "conflict", status: 409, title: "", message: "", reason: "already_generating" } };
    assert.deepEqual(feedbackStage("ready", conflict("feedback_not_generated"), already), {
      stage: "generating",
      byThisPage: false,
    });
  });

  it("reports a failed generation (nothing saved) with a retry path", () => {
    const failure = { kind: "unavailable", status: 503, title: "", message: "down", reason: "unavailable" };
    const state = feedbackStage("ready", conflict("feedback_not_generated"), { status: "error", problem: failure });
    assert.deepEqual(state, { stage: "generate_failed", problem: failure });
  });

  it("keeps the 501 sample flag so sample data is labelled, never shown as real", () => {
    const state = feedbackStage("ready", { status: "success", data: fixture, isSample: true }, idle);
    assert.equal(state.isSample, true);
  });

  it("surfaces other read errors as errors", () => {
    const network = { kind: "network", status: 0, title: "", message: "offline" };
    assert.equal(feedbackStage("ready", { status: "error", problem: network }, idle).stage, "error");
  });
});

describe("feedback content", () => {
  it("splits evidenced observations from tentative suggestions", () => {
    const { observed, suggestions } = splitFeedback(fixture.observations);
    assert.deepEqual(observed.map((o) => o.kind), ["observation"]);
    assert.deepEqual(suggestions.map((o) => o.kind), ["suggestion"]);
  });

  it("flags a lesson whose observations match none of its topic's objectives", () => {
    const objectives = ["obj_sle_solve_elimination", "obj_sle_scale_to_eliminate"];
    assert.equal(topicMismatch(fixture, "topic_simultaneous_linear_equations", objectives), false);
    const unlinked = { observations: fixture.observations.map((o) => ({ ...o, objective_id: null })) };
    assert.equal(topicMismatch(unlinked, "topic_simultaneous_linear_equations", objectives), true);
    assert.equal(topicMismatch(unlinked, null, objectives), false); // no topic: nothing to compare
    assert.equal(topicMismatch({ observations: [] }, "topic_x", objectives), false); // no claim either way
  });

  it("explains rate limits with the server's wait time", () => {
    const limited = { kind: "unavailable", status: 503, title: "", message: "x", reason: "rate_limited", retryAfterSeconds: 25 };
    assert.match(generateFailureHint(limited), /about 25 seconds/);
    assert.equal(generateFailureHint({ kind: "unavailable", status: 503, title: "", message: "Provider down." }), "Provider down.");
  });
});
