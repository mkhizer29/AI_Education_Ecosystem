// Unit tests for the content library rules (T01): validation, deep links, URL filters.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  DOCUMENT_ACCEPT,
  documentField,
  documentProblem,
  MAX_DOCUMENT_MB,
  validateDocument,
} from "../src/features/teacher/library/document-validation.ts";
import {
  fileHref,
  groupPassages,
  hasFilters,
  itemId,
  locatorLabel,
  matchHref,
  parseFilters,
  unitCountLabel,
  withParam,
} from "../src/features/teacher/library/library-state.ts";

const MB = 1024 * 1024;
const PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const file = (name, type, size = 1024) => ({ name, type, size });

describe("documentProblem", () => {
  for (const [name, type] of [
    ["a.pdf", "application/pdf"],
    ["A.PDF", "application/pdf"],
    ["a.pptx", PPTX],
    ["a.txt", "text/plain"],
    ["a.md", "text/plain"],
    ["a.md", ""],
    ["a.docx", "application/octet-stream"],
  ]) {
    it(`accepts ${name} (${type || "no type"})`, () => assert.equal(documentProblem(file(name, type)), null));
  }
  for (const [name, type, pattern] of [
    ["a.exe", "", /Choose a/],
    ["noext", "application/pdf", /Choose a/],
    ["a.pdf", "image/png", /doesn't match/],
    ["a.doc", "application/msword", /\.docx first/],
    ["a.ppt", "", /\.pptx first/],
    ["a.mp3", "audio/mpeg", /Upload lesson/],
  ]) {
    it(`rejects ${name} (${type})`, () => assert.match(documentProblem(file(name, type)), pattern));
  }
  it("checks size limits", () => {
    assert.equal(documentProblem(file("a.pdf", "application/pdf", MAX_DOCUMENT_MB * MB)), null);
    assert.match(documentProblem(file("a.pdf", "application/pdf", MAX_DOCUMENT_MB * MB + 1)), /25 MB/);
    assert.match(documentProblem(file("a.pdf", "application/pdf", 0)), /empty/);
  });
  it("lists every extension in the file picker", () => {
    for (const ext of [".pdf", ".pptx", ".docx", ".txt", ".md"]) assert.ok(DOCUMENT_ACCEPT.includes(ext));
  });
});

describe("validateDocument", () => {
  it("needs a file and a title", () => {
    assert.deepEqual(Object.keys(validateDocument({ file: null, title: "  " })).sort(), ["file", "title"]);
    assert.deepEqual(validateDocument({ file: file("a.pdf", "application/pdf"), title: "Notes" }), {});
    assert.ok(validateDocument({ file: file("a.pdf", "application/pdf"), title: "x".repeat(301) }).title);
  });
  it("maps server fields", () => {
    assert.equal(documentField("teacher_id"), "classId");
    assert.equal(documentField("topic_id"), "topicId");
    assert.equal(documentField("nope"), null);
  });
});

describe("labels", () => {
  it("names locators and counts", () => {
    assert.equal(locatorLabel("slide", 4), "Slide 4");
    assert.equal(unitCountLabel("page", 1), "1 page");
    assert.equal(unitCountLabel("section", 3), "3 sections");
    assert.equal(unitCountLabel("page", null), "Not read yet");
    assert.equal(unitCountLabel("page", 0), "0 pages");
  });
});

describe("links", () => {
  const recording = { recording_id: "rec_1", document_id: null };
  const document = { recording_id: null, document_id: "doc_1" };
  const toLibrary = (id, passage) => `/lib?item=${id}&passage=${passage}`;
  it("opens transcript matches in lesson analysis", () => {
    assert.equal(
      matchHref(recording, { kind: "transcript", segment_id: "seg_1" }, toLibrary),
      "/teacher/analysis?recording=rec_1&tab=transcript&segment=seg_1",
    );
  });
  it("opens passage matches in the library", () => {
    assert.equal(matchHref(document, { kind: "passage", passage_id: "psg_1" }, toLibrary), "/lib?item=doc_1&passage=psg_1");
    assert.equal(itemId(document), "doc_1");
    assert.equal(itemId(recording), "rec_1");
  });
  it("builds file links at a page or time", () => {
    const base = "http://api/api/v1/teacher/library/items/doc_1/file?teacher_id=tch_1";
    assert.equal(fileHref("http://api", "doc_1", "tch_1"), base);
    assert.equal(fileHref("http://api", "doc_1", "tch_1", { page: 3 }), `${base}#page=3`);
    assert.equal(fileHref("http://api", "doc_1", "tch_1", { startMs: 12_900 }), `${base}#t=12`);
  });
});

describe("URL filters", () => {
  const parse = (s) => parseFilters(new URLSearchParams(s));
  it("reads valid values", () => {
    const f = parse("q=abc&category=slides&topic=topic_x&class=cls_y&status=ready&offset=25");
    assert.deepEqual(f, { q: "abc", category: "slides", topicId: "topic_x", classId: "cls_y", status: "ready", offset: 25 });
    assert.ok(hasFilters(f));
  });
  it("ignores malformed values", () => {
    const f = parse("category=hack&topic=DROP&class=topic_x&status=?&offset=-5");
    assert.deepEqual(f, { q: "", category: "", topicId: "", classId: "", status: "", offset: 0 });
    assert.equal(hasFilters(f), false);
    assert.equal(parse("offset=1.5").offset, 0);
    assert.equal(parse(`q=${"x".repeat(500)}`).q.length, 200);
  });
  it("resets paging when a filter changes, not when an item is opened", () => {
    assert.equal(withParam("offset=25&q=a", "category", "notes"), "q=a&category=notes");
    assert.equal(withParam("offset=25&q=a", "item", "doc_1"), "offset=25&q=a&item=doc_1");
    assert.equal(withParam("q=a", "q", ""), "");
  });
  it("drops the highlighted passage when another item is opened", () => {
    assert.equal(withParam("item=doc_1&passage=psg_1", "item", "doc_2"), "item=doc_2");
  });
});

describe("groupPassages", () => {
  it("joins passages of the same page in order", () => {
    const p = (index, number, heading = null) => ({ passage_id: `psg_${index}`, index, number, heading, text: "t" });
    const groups = groupPassages([p(0, 1, "A"), p(1, 1, "A"), p(2, 3)]);
    assert.deepEqual(groups.map((g) => [g.number, g.heading, g.passages.length]), [[1, "A", 2], [3, null, 1]]);
    assert.deepEqual(groupPassages([]), []);
  });
});
