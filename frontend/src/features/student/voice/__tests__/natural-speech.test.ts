import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { NaturalSpeech, type AudioLike, type ClipRequest, type FetchClip } from "../natural-speech";

class FakeAudio implements AudioLike {
  static all: FakeAudio[] = [];
  src = "";
  currentTime = 0;
  duration = 2;
  onended: (() => void) | null = null;
  onerror: (() => void) | null = null;
  ontimeupdate: (() => void) | null = null;
  playing = false;
  constructor(private readonly refuse = false) {
    FakeAudio.all.push(this);
  }
  async play() {
    if (this.refuse) throw new Error("NotAllowedError");
    this.playing = true;
  }
  pause() {
    this.playing = false;
  }
  end() {
    this.playing = false;
    this.onended?.();
  }
}

const line = (text: string): ClipRequest => ({ text, personality: "juicy_gossip", tone: "playful", voiceId: null, rate: 1 });
const callbacks = () => ({ onStart: vi.fn(), onProgress: vi.fn(), onDone: vi.fn(), onFail: vi.fn() });
const settle = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
};
const playing = () => FakeAudio.all.filter((a) => a.playing);

beforeEach(() => {
  FakeAudio.all = [];
  let n = 0;
  vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => `blob:${++n}`, revokeObjectURL: () => {} }));
});
afterEach(() => vi.useRealTimers());

const engine = (fetchClip = vi.fn<FetchClip>(async () => new Blob(["x"])), refuse = false, wait = 1000) => ({
  fetchClip,
  speech: new NaturalSpeech(fetchClip, () => new FakeAudio(refuse), wait),
});

describe("NaturalSpeech", () => {
  it("starts with the first sentence on its own, then plays the rest in order without overlap", async () => {
    const { speech, fetchClip } = engine();
    const cb = callbacks();
    speech.speak(line("Girl, sit down for this. The nucleus is the boss. She holds the instructions."), cb);
    await settle();
    expect(fetchClip.mock.calls.map(([r]) => r.text)).toEqual([
      "Girl, sit down for this.",
      "The nucleus is the boss. She holds the instructions.",
    ]);
    expect(playing()).toHaveLength(1);
    expect(cb.onStart).toHaveBeenCalledTimes(1);
    FakeAudio.all[0].end();
    await settle();
    expect(playing()).toHaveLength(1);
    expect(cb.onDone).not.toHaveBeenCalled();
    FakeAudio.all[1].end();
    await settle();
    expect(cb.onDone).toHaveBeenCalledTimes(1);
    expect(cb.onStart).toHaveBeenCalledTimes(1);
  });

  it("reports progress across clips, so subtitles can follow", async () => {
    const { speech } = engine();
    const cb = callbacks();
    speech.speak(line("Twelve chars. Twelve chars."), cb);
    await settle();
    FakeAudio.all[0].currentTime = 1;
    FakeAudio.all[0].ontimeupdate?.();
    expect(cb.onProgress).toHaveBeenLastCalledWith(expect.closeTo(0.25, 1));
    FakeAudio.all[0].end();
    await settle();
    FakeAudio.all[1].currentTime = 2;
    FakeAudio.all[1].ontimeupdate?.();
    expect(cb.onProgress).toHaveBeenLastCalledWith(expect.closeTo(1, 1));
  });

  it("stops the old line when a new one starts, and never calls the old one back", async () => {
    const { speech } = engine();
    const first = callbacks();
    speech.speak(line("The first line goes here."), first);
    await settle();
    speech.speak(line("The second line goes here."), callbacks());
    await settle();
    expect(playing()).toHaveLength(1);
    FakeAudio.all[0].end();
    await settle();
    expect(first.onDone).not.toHaveBeenCalled();
  });

  it("reuses clips: a replay or a prefetched line is not fetched again", async () => {
    const { speech, fetchClip } = engine();
    speech.prefetch([line("The same line as before.")]);
    await settle();
    speech.speak(line("The same line as before."), callbacks());
    await settle();
    speech.speak(line("The same line as before."), callbacks());
    await settle();
    expect(fetchClip).toHaveBeenCalledTimes(1);
  });

  it("fails cleanly from the start when the server can't speak", async () => {
    const { speech } = engine(vi.fn(async () => Promise.reject(new Error("503"))));
    const cb = callbacks();
    speech.speak(line("Nobody can say this line."), cb);
    await settle();
    expect(cb.onFail).toHaveBeenCalledWith(0);
    expect(cb.onStart).not.toHaveBeenCalled();
  });

  it("says where it stopped when a later clip fails, so the rest can be said another way", async () => {
    let calls = 0;
    const { speech } = engine(vi.fn(async () => (++calls === 1 ? new Blob(["x"]) : Promise.reject(new Error("503")))));
    const cb = callbacks();
    speech.speak(line("This part works fine. This part does not."), cb);
    await settle();
    FakeAudio.all[0].end();
    await settle();
    expect(cb.onFail).toHaveBeenCalledWith("This part works fine. ".length);
  });

  it("gives up on a clip that takes too long", async () => {
    vi.useFakeTimers();
    const { speech } = engine(vi.fn(() => new Promise<Blob>(() => {})), false, 500);
    const cb = callbacks();
    speech.speak(line("This clip never arrives here."), cb);
    await vi.advanceTimersByTimeAsync(600);
    expect(cb.onFail).toHaveBeenCalledWith(0);
  });

  it("reports a browser that refuses to play sound", async () => {
    const { speech } = engine(undefined, true);
    const cb = callbacks();
    speech.speak(line("The browser blocks this one."), cb);
    await settle();
    expect(cb.onFail).toHaveBeenCalledWith(0);
  });

  it("has nothing to say for empty text", () => {
    expect(engine().speech.speak(line("   "), callbacks())).toBe(false);
  });
});
