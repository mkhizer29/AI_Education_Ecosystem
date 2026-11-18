// Unit tests for the P08 processing UI rules (what to show, when to poll, which action to offer).
// Run with `npm test`.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  failedStage,
  POLL_INTERVAL_MS,
  processAction,
  processingMessage,
  shouldPoll,
  summaryAvailable,
  transcriptAvailable,
} from "../src/features/teacher/recordings/processing-state.ts";

const rec = (status, error = null) => ({ status, error });
const failedAt = (code, message = "Something went wrong.") => rec("failed", { code, message });

describe("polling", () => {
  it("polls only while the backend is working", () => {
    assert.equal(shouldPoll("transcribing"), true);
    assert.equal(shouldPoll("summarizing"), true);
    for (const status of ["uploaded", "ready", "failed"]) assert.equal(shouldPoll(status), false, status);
  });

  it("uses a modest interval", () => assert.ok(POLL_INTERVAL_MS >= 2000 && POLL_INTERVAL_MS <= 10000));
});

describe("failure stage", () => {
  it("reads the stage from the backend error code", () => {
    assert.equal(failedStage(failedAt("summarization_failed")), "summarization");
    assert.equal(failedStage(failedAt("summarization_rate_limited")), "summarization");
    assert.equal(failedStage(failedAt("summarization_interrupted")), "summarization");
    assert.equal(failedStage(failedAt("transcription_rate_limited")), "transcription");
    assert.equal(failedStage(failedAt("no_speech_detected")), "transcription");
    assert.equal(failedStage(failedAt("ffmpeg_missing")), "transcription");
    assert.equal(failedStage(rec("failed")), "transcription");
    assert.equal(failedStage(rec("ready")), null);
  });
});

describe("availability", () => {
  it("transcript exists from summarising onwards, and survives a summary failure", () => {
    assert.equal(transcriptAvailable(rec("uploaded")), false);
    assert.equal(transcriptAvailable(rec("transcribing")), false);
    assert.equal(transcriptAvailable(rec("summarizing")), true);
    assert.equal(transcriptAvailable(rec("ready")), true);
    assert.equal(transcriptAvailable(failedAt("summarization_failed")), true);
    assert.equal(transcriptAvailable(failedAt("transcription_failed")), false);
  });

  it("summary only when ready (never from local state)", () => {
    assert.equal(summaryAvailable(rec("ready")), true);
    for (const r of [rec("uploaded"), rec("transcribing"), rec("summarizing"), failedAt("summarization_failed")]) {
      assert.equal(summaryAvailable(r), false);
    }
  });
});

describe("actions and messages", () => {
  it("offers Process for new uploads and Retry after failure only", () => {
    assert.deepEqual(processAction(rec("uploaded")), { label: "Process recording", retry: false });
    assert.deepEqual(processAction(failedAt("transcription_failed")), { label: "Retry processing", retry: true });
    for (const status of ["transcribing", "summarizing", "ready"]) assert.equal(processAction(rec(status)), null);
  });

  it("explains failures with the backend's message", () => {
    assert.equal(
      processingMessage(failedAt("transcription_rate_limited", "Wait a minute, then retry processing.")),
      "Processing failed: Wait a minute, then retry processing.",
    );
    assert.match(processingMessage(rec("summarizing")), /Transcript ready/);
    assert.match(processingMessage(rec("uploaded")), /hasn't been processed/);
  });
});
