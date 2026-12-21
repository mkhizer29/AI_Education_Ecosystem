import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  classifyRecognitionError,
  getRecognitionConstructor,
  SpeechRecognitionSession,
  type RecognitionConstructor,
} from "../speech-recognition";
import { FakeRecognition } from "./fakes";

const Ctor = FakeRecognition as unknown as RecognitionConstructor;

function makeSession() {
  const cb = {
    onListening: vi.fn(),
    onInterim: vi.fn(),
    onFinal: vi.fn(),
    onError: vi.fn(),
    onEnd: vi.fn(),
  };
  const session = new SpeechRecognitionSession(Ctor, cb, "en-GB");
  return { session, cb, rec: FakeRecognition.last };
}

beforeEach(() => {
  FakeRecognition.instances = [];
});

describe("browser support", () => {
  it("finds the standard or webkit-prefixed constructor", () => {
    expect(getRecognitionConstructor({ SpeechRecognition: FakeRecognition })).toBe(FakeRecognition);
    expect(getRecognitionConstructor({ webkitSpeechRecognition: FakeRecognition })).toBe(
      FakeRecognition,
    );
  });

  it("reports unsupported browsers", () => {
    expect(getRecognitionConstructor({})).toBeNull();
    expect(getRecognitionConstructor(undefined)).toBeNull();
  });
});

describe("SpeechRecognitionSession", () => {
  it("configures one-shot English recognition with interim results", () => {
    const { session, rec, cb } = makeSession();
    session.start();
    expect(rec.lang).toBe("en-GB");
    expect(rec.continuous).toBe(false);
    expect(rec.interimResults).toBe(true);
    expect(rec.startCalls).toBe(1);
    expect(cb.onListening).toHaveBeenCalledOnce();
  });

  it("shows interim words and delivers the final transcript once", () => {
    const { session, rec, cb } = makeSession();
    session.start();
    rec.result([["Can you explain", false]]);
    expect(cb.onInterim).toHaveBeenLastCalledWith("Can you explain");
    rec.result([["Can you explain elimination?", true]]);
    rec.end();
    rec.end(); // a stray second end event must not resend
    expect(cb.onFinal).toHaveBeenCalledTimes(1);
    expect(cb.onFinal).toHaveBeenCalledWith("Can you explain elimination?");
    expect(cb.onError).not.toHaveBeenCalled();
    expect(cb.onEnd).toHaveBeenCalledTimes(1);
  });

  it("never sends interim results as the final message", () => {
    const { session, rec, cb } = makeSession();
    session.start();
    rec.result([["half a", false]]);
    rec.result([["half a sentence", false]]);
    expect(cb.onFinal).not.toHaveBeenCalled();
  });

  it("treats an empty recognition as no speech, never an empty transcript", () => {
    const { session, rec, cb } = makeSession();
    session.start();
    rec.result([["   ", true]]);
    rec.end();
    expect(cb.onFinal).not.toHaveBeenCalled();
    expect(cb.onError).toHaveBeenCalledWith("no-speech", undefined);
  });

  it("uses the last interim words when the student presses stop", () => {
    const { session, rec, cb } = makeSession();
    session.start();
    rec.result([["why multiply by two", false]]);
    session.stop();
    expect(rec.stopCalls).toBe(1);
    rec.end();
    expect(cb.onFinal).toHaveBeenCalledWith("why multiply by two");
  });

  it.each([
    ["not-allowed", "permission-denied"],
    ["service-not-allowed", "permission-denied"],
    ["no-speech", "no-speech"],
    ["audio-capture", "no-microphone"],
    ["network", "network"],
    ["something-new", "failed"],
  ])("maps browser error %s to %s, once", (code, kind) => {
    const { session, rec, cb } = makeSession();
    session.start();
    rec.error(code);
    rec.end();
    expect(cb.onError).toHaveBeenCalledTimes(1);
    expect(cb.onError.mock.calls[0][0]).toBe(kind);
    expect(cb.onFinal).not.toHaveBeenCalled();
  });

  it("ignores 'aborted' (our own cancel)", () => {
    expect(classifyRecognitionError("aborted")).toBeNull();
  });

  it("cancel discards words and late browser events", () => {
    const { session, rec, cb } = makeSession();
    session.start();
    rec.result([["something", true]]);
    session.cancel();
    expect(rec.abortCalls).toBe(1);
    rec.end();
    rec.error("network");
    expect(cb.onFinal).not.toHaveBeenCalled();
    expect(cb.onError).not.toHaveBeenCalled();
    expect(cb.onEnd).toHaveBeenCalledTimes(1);
    expect(session.isActive).toBe(false);
  });

  it("reports a start failure instead of throwing", () => {
    const cb = { onFinal: vi.fn(), onError: vi.fn(), onEnd: vi.fn() };
    const session = new SpeechRecognitionSession(Ctor, cb);
    FakeRecognition.last.throwOnStart = new Error("InvalidStateError");
    session.start();
    expect(cb.onError).toHaveBeenCalledWith("failed", "InvalidStateError");
    expect(cb.onEnd).toHaveBeenCalledOnce();
  });

  it("loses microphone access mid-session as a visible error", () => {
    const { session, rec, cb } = makeSession();
    session.start();
    rec.result([["partial", false]]);
    rec.error("audio-capture");
    rec.end();
    expect(cb.onError).toHaveBeenCalledWith("no-microphone", "audio-capture");
    expect(cb.onFinal).not.toHaveBeenCalled();
  });
});
