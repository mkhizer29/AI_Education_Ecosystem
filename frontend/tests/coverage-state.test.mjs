// Unit tests for lesson coverage rules (T03).
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  coverageStage,
  draftFromPlan,
  LIMIT_LABEL,
  planBody,
  planProblem,
  planSourceText,
  STATUS_ORDER,
  STATUS_VIEW,
  statusCounts,
} from "../src/features/teacher/analysis/coverage-state.ts";

const report = { objectives: [], events: [], transcript: {}, disclaimer: "", generated_at: "" };
const ok = (data) => ({ status: "success", data: { report: null, stale: false, error: null, ...data } });

describe("coverageStage", () => {
  it("needs a processed recording", () => {
    assert.equal(coverageStage("uploaded", ok({ status: "ready", report })).stage, "processing_required");
  });
  it("follows the server's state", () => {
    assert.equal(coverageStage("ready", { status: "loading" }).stage, "loading");
    assert.equal(coverageStage("ready", { status: "error", problem: { kind: "network" } }).stage, "error");
    assert.equal(coverageStage("ready", ok({ status: "not_generated" })).stage, "not_generated");
    assert.deepEqual(coverageStage("ready", ok({ status: "generating" })), { stage: "generating", report: null });
    assert.deepEqual(coverageStage("ready", ok({ status: "ready", report, stale: true })), { stage: "ready", report, stale: true });
  });
  it("keeps the earlier report when a new run fails", () => {
    const s = coverageStage("ready", ok({ status: "failed", report, error: { code: "x", message: "Busy." } }));
    assert.deepEqual(s, { stage: "failed", message: "Busy.", report });
    assert.ok(coverageStage("ready", ok({ status: "failed" })).message);
  });
});

describe("statuses", () => {
  it("tells suspected gaps and missing evidence apart", () => {
    const gap = STATUS_VIEW.possible_gap;
    const unknown = STATUS_VIEW.insufficient_evidence;
    assert.notEqual(gap.label, unknown.label);
    assert.notEqual(gap.tone, unknown.tone);
    assert.equal(STATUS_ORDER.length, Object.keys(STATUS_VIEW).length);
  });
  it("counts only statuses that occur, in order", () => {
    const objectives = ["possible_gap", "covered", "covered"].map((status) => ({ status }));
    assert.deepEqual(statusCounts({ objectives }), [
      { status: "covered", count: 2 },
      { status: "possible_gap", count: 1 },
    ]);
  });
  it("never blames or scores the teacher", () => {
    const words = [...Object.values(STATUS_VIEW).flatMap((v) => [v.label, v.help]), ...Object.values(LIMIT_LABEL)];
    for (const text of words) assert.doesNotMatch(text, /you did|failed|missed|score|poor|bad/i);
  });
});

describe("plan editor", () => {
  const plan = {
    objectives: [
      { key: "O1", objective_id: "obj_a", text: "A" },
      { key: "O2", objective_id: null, text: "Mine" },
    ],
  };
  it("round-trips a plan", () => {
    const draft = draftFromPlan(plan);
    assert.deepEqual(draft, { objectiveIds: ["obj_a"], own: "Mine" });
    assert.deepEqual(planBody(draft), [{ objective_id: "obj_a" }, { text: "Mine" }]);
  });
  it("cleans lines", () => {
    assert.deepEqual(planBody({ objectiveIds: [], own: "  a   b \n\n c " }), [{ text: "a b" }, { text: "c" }]);
  });
  it("validates", () => {
    const own = (lines) => ({ objectiveIds: [], own: lines.join("\n") });
    assert.equal(planProblem(own(["Fine"])), null);
    assert.match(planProblem(own([" "])), /at least one/);
    assert.match(planProblem(own(Array.from({ length: 13 }, (_, i) => `n${i}`))), /at most 12/);
    assert.match(planProblem({ objectiveIds: Array.from({ length: 12 }, (_, i) => `obj_${i}`), own: "x" }), /you have 13/);
    assert.match(planProblem(own(["Same", "same"])), /the same/);
    assert.match(planProblem(own(["x".repeat(301)])), /300/);
  });
  it("says where the plan comes from", () => {
    assert.notEqual(planSourceText({ source: "teacher" }), planSourceText({ source: "topic" }));
    assert.match(planSourceText({ source: "none" }), /No plan/);
  });
});
