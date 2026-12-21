// Unit tests for the recording upload form rules (P07).
// Run with `npm test` (Node's built-in test runner; Node strips the TypeScript types on import).
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  ACCEPT_ATTRIBUTE,
  fileProblem,
  MAX_UPLOAD_MB,
  serverFieldToFormField,
  titleFromFilename,
  validateUpload,
} from "../src/features/teacher/recordings/upload-validation.ts";

const MB = 1024 * 1024;
const file = (name, type, size = 1024) => ({ name, type, size });
const valid = { file: file("lesson.mp3", "audio/mpeg"), title: "Week 6", classId: "cls_demo_grade10", topicId: "" };

describe("fileProblem", () => {
  for (const [name, type] of [
    ["lesson.mp3", "audio/mpeg"],
    ["lesson.wav", "audio/wav"],
    ["lesson.m4a", "audio/x-m4a"],
    ["lesson.mp4", "video/mp4"],
    ["lesson.webm", "video/webm"],
    ["voice.webm", "audio/webm"],
    ["LESSON.MP3", "audio/mpeg"],
    ["lesson.m4a", ""], // some browsers send no type
    ["lesson.mp4", "application/octet-stream"],
  ]) {
    it(`accepts ${name} (${type || "no type"})`, () => assert.equal(fileProblem(file(name, type)), null));
  }

  for (const [name, type] of [
    ["notes.txt", "text/plain"],
    ["photo.png", "image/png"],
    ["lesson.mov", "video/quicktime"],
    ["lesson.ogg", "audio/ogg"],
    ["lesson", "audio/mpeg"],
    [".mp3", "audio/mpeg"],
  ]) {
    it(`rejects unsupported ${name}`, () => assert.match(fileProblem(file(name, type)), /Choose an MP3, WAV, M4A, MP4 or WebM file/));
  }

  it("rejects a type that contradicts the extension", () => {
    assert.match(fileProblem(file("lesson.mp3", "image/png")), /doesn't match its \.mp3 extension/);
  });

  it("rejects empty files", () => assert.equal(fileProblem(file("lesson.mp3", "audio/mpeg", 0)), "This file is empty."));

  it("enforces the size limit inclusively", () => {
    assert.equal(fileProblem(file("lesson.mp3", "audio/mpeg", MAX_UPLOAD_MB * MB)), null);
    assert.match(fileProblem(file("lesson.mp3", "audio/mpeg", MAX_UPLOAD_MB * MB + 1)), /200 MB or smaller/);
    assert.match(fileProblem(file("lesson.mp3", "audio/mpeg", 2 * MB), 1), /1 MB or smaller/);
  });
});

describe("validateUpload", () => {
  it("passes a complete form", () => assert.deepEqual(validateUpload(valid), {}));

  it("requires a file, title and class", () => {
    const errors = validateUpload({ file: null, title: "  ", classId: "", topicId: "" });
    assert.deepEqual(Object.keys(errors).sort(), ["classId", "file", "title"]);
  });

  it("limits the title to 300 characters", () => {
    assert.ok(validateUpload({ ...valid, title: "x".repeat(301) }).title);
    assert.equal(validateUpload({ ...valid, title: "x".repeat(300) }).title, undefined);
  });

  it("topic is optional", () => assert.equal(validateUpload({ ...valid, topicId: "" }).topicId, undefined));
});

describe("server error mapping", () => {
  it("maps backend field locations onto form fields", () => {
    assert.equal(serverFieldToFormField("file"), "file");
    assert.equal(serverFieldToFormField("title"), "title");
    assert.equal(serverFieldToFormField("class_id"), "classId");
    assert.equal(serverFieldToFormField("teacher_id"), "classId");
    assert.equal(serverFieldToFormField("topic_id"), "topicId");
    assert.equal(serverFieldToFormField("request"), null);
  });
});

describe("helpers", () => {
  it("derives a title from the filename", () => {
    assert.equal(titleFromFilename("week-6_elimination.mp3"), "week 6 elimination");
  });

  it("the file picker accepts exactly the supported extensions", () => {
    for (const ext of [".mp3", ".wav", ".m4a", ".mp4", ".webm"]) assert.ok(ACCEPT_ATTRIBUTE.includes(ext));
    assert.ok(!ACCEPT_ATTRIBUTE.includes(".mov"));
    assert.ok(!ACCEPT_ATTRIBUTE.includes("audio/*"));
  });
});
