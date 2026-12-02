// Unit tests for the System health page (S07).
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  axis,
  compact,
  costText,
  dayLabel,
  errorShare,
  featureLabel,
  formatMs,
  outcomeLabel,
  shortRoute,
  tokens,
  uptime,
} from "../src/features/teacher/settings/system-state.ts";

describe("numbers", () => {
  it("formats durations", () => {
    assert.deepEqual([0, 999, 1000, 12_340, null].map(formatMs), ["0 ms", "999 ms", "1.0 s", "12.3 s", "—"]);
  });
  it("compacts large counts only", () => {
    assert.deepEqual([0, 9_999, 10_000, 12_400, 999_499, 3_100_000].map(compact), ["0", "9,999", "10K", "12.4K", "999K", "3.1M"]);
  });
  it("shows error share without hiding small ones", () => {
    const share = (server_errors, requests) => errorShare({ server_errors, requests });
    assert.deepEqual([share(0, 0), share(0, 10), share(1, 5000), share(1, 50)], ["—", "0%", "<0.1%", "2.0%"]);
  });
  it("never claims a cost on the free tier", () => {
    assert.match(costText({ estimated_cost_usd: 0 }, false), /Free tier/);
    assert.equal(costText({ estimated_cost_usd: 0.0123 }, true), "About $0.0123");
    assert.equal(costText({ estimated_cost_usd: 12.5 }, true), "About $12.50");
  });
  it("adds both kinds of tokens", () => assert.equal(tokens({ prompt_tokens: 3, completion_tokens: 4 }), 7));
});

describe("axis", () => {
  it("uses round numbers that fit the data", () => {
    assert.deepEqual(axis(0), { max: 1, ticks: [0, 1] });
    assert.deepEqual(axis(7), { max: 10, ticks: [0, 5, 10] });
    assert.deepEqual(axis(1200).ticks, [0, 1000, 2000]);
    assert.equal(axis(5000).max, 5000);
    for (const n of [1, 3, 19, 480, 99_999]) assert.ok(axis(n).max >= n);
  });
});

describe("labels", () => {
  it("names known and new features and outcomes", () => {
    assert.equal(featureLabel("library_answer"), "Virtual TA (everything)");
    assert.equal(featureLabel("brand_new_thing"), "Brand new thing");
    assert.equal(outcomeLabel("held_back"), "Held back (free limit)");
    assert.equal(outcomeLabel("odd_case"), "Odd case");
  });
  it("shortens routes and dates", () => {
    assert.equal(shortRoute("/api/v1/health"), "/health");
    assert.equal(shortRoute("(no route)"), "(no route)");
    assert.equal(dayLabel("2026-12-01"), "1 Dec");
  });
  it("describes uptime", () => {
    const from = "2026-12-01T00:00:00Z";
    assert.equal(uptime(from, "2026-12-01T00:05:30Z"), "5 min");
    assert.equal(uptime(from, "2026-12-01T03:20:00Z"), "3 h 20 min");
    assert.equal(uptime(from, "2026-12-05T00:00:00Z"), "4 days");
    assert.equal(uptime(from, "2026-11-30T00:00:00Z"), "0 min");
  });
});
