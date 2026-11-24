// Unit tests for the bilingual transcript view rules. Run with `npm test`.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  DEFAULT_VIEW_MODE,
  matchesSearch,
  parseViewMode,
  shouldPollView,
  transformationTag,
  VIEW_MODES,
  VIEW_POLL_INTERVAL_MS,
} from "../src/features/teacher/analysis/transcript-view-state.ts";

describe("view modes", () => {
  it("offers English + Roman Urdu, English only and the original, in that order", () => {
    assert.deepEqual(
      VIEW_MODES.map((m) => [m.id, m.label]),
      [
        ["mixed", "English + Roman Urdu"],
        ["english", "English only"],
        ["original", "Original"],
      ],
    );
  });

  it("parses the URL value and falls back to the default", () => {
    assert.equal(parseViewMode("english"), "english");
    assert.equal(parseViewMode("original"), "original");
    for (const bad of [null, undefined, "", "french", "MIXED"]) assert.equal(parseViewMode(bad), DEFAULT_VIEW_MODE);
    assert.equal(DEFAULT_VIEW_MODE, "mixed");
  });

  it("states that translations are not quotes", () => {
    assert.match(VIEW_MODES.find((m) => m.id === "english").note, /not quotes/);
    assert.match(VIEW_MODES.find((m) => m.id === "original").note, /quotes come from this text/);
  });
});

describe("polling", () => {
  it("polls only while a view is generating", () => {
    assert.equal(shouldPollView("generating"), true);
    for (const s of ["not_generated", "ready", "failed", undefined]) assert.equal(shouldPollView(s), false);
    assert.ok(VIEW_POLL_INTERVAL_MS >= 2000);
  });
});

describe("segments", () => {
  it("tags converted lines only", () => {
    assert.equal(transformationTag({ transformation: "transliterated" }), "Roman Urdu");
    assert.equal(transformationTag({ transformation: "translated" }), "Translated");
    assert.equal(transformationTag({ transformation: "none" }), null);
  });

  it("searches the displayed text and the original transcription", () => {
    const seg = { text: "Now, when a function calls itself", original_text: "اب دیکھو جب function" };
    assert.equal(matchesSearch(seg, "calls itself"), true);
    assert.equal(matchesSearch(seg, "دیکھو"), true);
    assert.equal(matchesSearch(seg, "  "), true);
    assert.equal(matchesSearch(seg, "pointer"), false);
  });
});
