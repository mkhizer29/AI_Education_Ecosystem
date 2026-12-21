// Unit tests for whole-library answers (T02): disclosures, source links, scope.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  askItemHref,
  coverageText,
  parseScope,
  scopeKey,
  sourceHref,
  sourceKey,
  supportNote,
} from "../src/features/teacher/assistant/library-answer-state.ts";

const line = { kind: "transcript", recording_id: "rec_1", segment_id: "seg_1", uncertain: false };
const page = { kind: "passage", document_id: "doc_1", passage_id: "psg_1", uncertain: false };
const unclear = { ...line, segment_id: "seg_2", uncertain: true };
const answer = (over) => ({ answerable: true, support: "explicit", sources: [line], ...over });

describe("supportNote", () => {
  it("says nothing extra when the answer is clearly stated", () => {
    assert.equal(supportNote(answer({})), null);
    assert.equal(supportNote(answer({ sources: [line, unclear] })), null);
  });
  it("discloses not found, implied and unclear answers", () => {
    assert.match(supportNote(answer({ answerable: false, support: "none", sources: [] })).text, /Not found/);
    assert.match(supportNote(answer({ support: "inferred" })).text, /Implied/);
    assert.match(supportNote(answer({ support: "inferred", sources: [unclear] })).text, /unclear audio/);
  });
});

describe("coverageText", () => {
  const text = (recordings_searched, documents_searched, not_searchable = 0, partial = false) =>
    coverageText({ coverage: { recordings_searched, documents_searched, not_searchable, partial } });
  it("describes what was searched", () => {
    assert.equal(text(2, 1), "Searched 2 recordings and 1 document.");
    assert.equal(text(1, 0), "Searched 1 recording.");
    assert.equal(text(0, 3), "Searched 3 documents.");
  });
  it("discloses samples and unsearchable items", () => {
    assert.equal(text(2, 0, 0, true), "Looked at a sample of 2 recordings.");
    assert.match(text(1, 1, 1), /1 item couldn't be searched/);
    assert.match(text(1, 1, 4), /4 items couldn't be searched/);
  });
});

describe("source links", () => {
  it("opens the transcript line or the highlighted passage", () => {
    assert.equal(sourceHref(line), "/teacher/analysis?recording=rec_1&tab=transcript&view=original&segment=seg_1");
    assert.equal(sourceHref(page), "/teacher/library?item=doc_1&passage=psg_1");
    assert.deepEqual([sourceKey(line), sourceKey(page)], ["seg_1", "psg_1"]);
  });
});

describe("scope", () => {
  const parse = (s) => parseScope(new URLSearchParams(s));
  it("reads valid IDs and ignores the rest", () => {
    assert.deepEqual(parse("class=cls_a&topic=topic_b&item=doc_c"), { classId: "cls_a", topicId: "topic_b", itemId: "doc_c" });
    assert.deepEqual(parse("class=stu_a&topic=<x>&item=seg_1"), { classId: "", topicId: "", itemId: "" });
    assert.equal(parse("item=rec_9").itemId, "rec_9");
  });
  it("keeps conversations about different scopes apart", () => {
    const keys = ["", "class=cls_a", "topic=topic_b", "item=doc_c"].map((s) => scopeKey(parse(s)));
    assert.equal(new Set(keys).size, 4);
    assert.ok(!keys.includes("rec_1")); // never collides with a one-lesson conversation
  });
  it("links to a chat about one item", () => {
    assert.equal(askItemHref("doc_1"), "/teacher/assistant?scope=library&item=doc_1");
  });
});
