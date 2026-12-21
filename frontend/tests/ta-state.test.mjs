// Unit tests for the Virtual TA chat rules (P09). Run with `npm test`.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  canAsk,
  evidenceHref,
  isSendable,
  MAX_QUESTION_LENGTH,
  SUGGESTIONS,
} from "../src/features/teacher/assistant/ta-state.ts";

describe("Virtual TA availability", () => {
  it("only lets teachers ask about fully processed recordings", () => {
    assert.equal(canAsk("ready"), true);
    for (const status of ["uploaded", "transcribing", "summarizing", "failed"]) assert.equal(canAsk(status), false);
  });
});

describe("sending", () => {
  it("requires a non-blank question within the contract limit and no request in flight", () => {
    assert.equal(isSendable("What did I cover?", false), true);
    assert.equal(isSendable("   ", false), false);
    assert.equal(isSendable("What did I cover?", true), false);
    assert.equal(isSendable("x".repeat(MAX_QUESTION_LENGTH), false), true);
    assert.equal(isSendable("x".repeat(MAX_QUESTION_LENGTH + 1), false), false);
    assert.equal(MAX_QUESTION_LENGTH, 2000);
  });
});

describe("evidence links", () => {
  it("open the ORIGINAL transcript at the cited segment", () => {
    const href = evidenceHref("rec_0123456789abcdef", "seg_rec_0123456789abcdef_0042");
    const url = new URL(href, "http://localhost");
    assert.equal(url.pathname, "/teacher/analysis");
    assert.equal(url.searchParams.get("recording"), "rec_0123456789abcdef");
    assert.equal(url.searchParams.get("tab"), "transcript");
    assert.equal(url.searchParams.get("view"), "original");
    assert.equal(url.searchParams.get("segment"), "seg_rec_0123456789abcdef_0042");
  });
});

describe("suggestions", () => {
  it("are subject-neutral and include a Roman Urdu starter", () => {
    assert.ok(SUGGESTIONS.length >= 3);
    assert.ok(SUGGESTIONS.some((s) => /kya|samjhaya/.test(s)));
    assert.ok(!SUGGESTIONS.some((s) => /equation|eliminat/i.test(s)));
  });
});
