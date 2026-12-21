import { describe, expect, it, vi } from "vitest";

import {
  getSpeechSynthesis,
  pickVoice,
  setPreferredVoiceURI,
  SpeechPlayer,
  splitForSpeech,
  type UtteranceConstructor,
} from "../speech-synthesis";
import { cleanForSpeech, latexToWords, spokenTextFor } from "../spoken-text";
import { FakeSynth, FakeUtterance, voice } from "./fakes";

function makePlayer(synth = new FakeSynth()) {
  const cb = { onChange: vi.fn(), onError: vi.fn() };
  const player = new SpeechPlayer(
    synth,
    FakeUtterance as unknown as UtteranceConstructor,
    cb,
    { lang: "en-GB" },
  );
  return { player, synth, cb };
}

describe("support detection", () => {
  it("needs both speechSynthesis and SpeechSynthesisUtterance", () => {
    expect(getSpeechSynthesis({})).toBeNull();
    expect(getSpeechSynthesis({ speechSynthesis: new FakeSynth() })).toBeNull();
    expect(
      getSpeechSynthesis({ speechSynthesis: new FakeSynth(), SpeechSynthesisUtterance: FakeUtterance }),
    ).not.toBeNull();
  });
});

describe("pickVoice", () => {
  it("prefers the requested English locale and local voices", () => {
    const voices = [
      voice("Deutsch", "de-DE", { default: true }),
      voice("US Online", "en-US"),
      voice("UK Online", "en-GB"),
      voice("UK Local", "en-GB", { localService: true }),
    ];
    expect(pickVoice(voices, "en-GB")?.name).toBe("UK Local");
  });

  it("falls back to any English voice, and never to another language", () => {
    expect(pickVoice([voice("US", "en_US")], "en-GB")?.name).toBe("US");
    expect(pickVoice([voice("Français", "fr-FR", { default: true })], "en-GB")).toBeNull();
    expect(pickVoice([], "en-GB")).toBeNull();
  });
});

describe("SpeechPlayer", () => {
  it("speaks the given text in English and reports when it finishes", () => {
    const { player, synth, cb } = makePlayer();
    synth.loadVoices([voice("UK", "en-GB", { localService: true })]);
    expect(player.speak("msg_1", "Add the two equations. Then solve for x.")).toBe(true);
    expect(cb.onChange).toHaveBeenLastCalledWith("msg_1");
    expect(synth.spoken.map((u) => u.text).join(" ")).toBe(
      "Add the two equations. Then solve for x.",
    );
    expect(synth.spoken[0].voice?.name).toBe("UK");
    expect(synth.spoken[0].rate).toBe(1);
    synth.finishAll();
    expect(cb.onChange).toHaveBeenLastCalledWith(null);
  });

  it("uses the voice chosen in the voice preview, and the automatic one otherwise", () => {
    const { player, synth } = makePlayer();
    synth.loadVoices([voice("UK", "en-GB", { localService: true }), voice("Aria", "en-US")]);
    setPreferredVoiceURI("Aria");
    player.speak("msg_1", "Hello.");
    expect(synth.spoken[0].voice?.name).toBe("Aria");
    setPreferredVoiceURI(null);
    player.speak("msg_2", "Hello.");
    expect(synth.spoken[1].voice?.name).toBe("UK");
  });

  it("works before voices have loaded (browser default voice, English lang)", () => {
    const { player, synth } = makePlayer();
    player.speak("msg_1", "Hello.");
    expect(synth.spoken[0].voice).toBeNull();
    expect(synth.spoken[0].lang).toBe("en-GB");
  });

  it("does nothing for empty speech", () => {
    const { player, synth, cb } = makePlayer();
    expect(player.speak("msg_1", "   ")).toBe(false);
    expect(synth.spoken).toHaveLength(0);
    expect(cb.onChange).not.toHaveBeenCalledWith("msg_1");
  });

  it("stop cancels playback", () => {
    const { player, synth, cb } = makePlayer();
    player.speak("msg_1", "One. Two.");
    const before = synth.cancelCalls;
    player.stop();
    expect(synth.cancelCalls).toBe(before + 1);
    expect(cb.onChange).toHaveBeenLastCalledWith(null);
  });

  it("a new message replaces the old one; late events from the old one are ignored", () => {
    const { player, synth, cb } = makePlayer();
    player.speak("msg_1", "First reply.");
    const first = synth.spoken[0];
    player.speak("msg_2", "Second reply.");
    expect(cb.onChange).toHaveBeenLastCalledWith("msg_2");
    first.onerror?.({ error: "interrupted" });
    first.onend?.();
    expect(cb.onChange).toHaveBeenLastCalledWith("msg_2");
    expect(cb.onError).not.toHaveBeenCalled();
    expect(player.currentId).toBe("msg_2");
  });

  it("uses an Urdu voice for Urdu beats and falls back to text when only English is available", () => {
    const { player, synth } = makePlayer();
    synth.loadVoices([voice("UK", "en-GB")]);
    setPreferredVoiceURI("UK");
    try {
      expect(player.speak("urdu", "مساوات", undefined, undefined, { language: "ur-PK" })).toBe(false);
      expect(synth.spoken).toHaveLength(0);
      synth.loadVoices([voice("UK", "en-GB"), voice("Urdu", "ur-PK")]);
      expect(player.speak("urdu", "مساوات", undefined, undefined, { language: "ur-PK" })).toBe(true);
      expect(synth.spoken[0].voice?.name).toBe("Urdu");
    } finally {
      setPreferredVoiceURI(null);
    }
  });

  it("reports a real synthesis failure and stops", () => {
    const { player, synth, cb } = makePlayer();
    const done = vi.fn();
    player.speak("msg_1", "Hello.", done);
    synth.spoken[0].onerror?.({ error: "audio-busy" });
    expect(done).toHaveBeenCalledWith(false);
    expect(cb.onError).toHaveBeenCalledWith("audio-busy");
    expect(cb.onChange).toHaveBeenLastCalledWith(null);
  });

  it("reports when the browser throws on speak", () => {
    const synth = new FakeSynth();
    synth.throwOnSpeak = new Error("not allowed");
    const { player, cb } = makePlayer(synth);
    player.speak("msg_1", "Hello.");
    expect(cb.onError).toHaveBeenCalledWith("not allowed");
    expect(cb.onChange).toHaveBeenLastCalledWith(null);
  });

  it("disposing an unused preview leaves the lesson speech playing", () => {
    const { player, synth } = makePlayer();
    player.dispose();
    expect(synth.cancelCalls).toBe(0);
  });

  it("dispose cancels speech and stops listening for voice changes", () => {
    const { player, synth } = makePlayer();
    player.speak("msg_1", "Hello.");
    player.dispose();
    expect(synth.cancelCalls).toBeGreaterThan(0);
  });
});

describe("splitForSpeech", () => {
  it("keeps short text whole and splits long text at sentences", () => {
    expect(splitForSpeech("x equals seven.")).toEqual(["x equals seven."]);
    const long = Array.from({ length: 12 }, (_, i) => `This is sentence number ${i}.`).join(" ");
    const chunks = splitForSpeech(long);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.every((c) => c.length <= 220)).toBe(true);
    expect(chunks.join(" ")).toBe(long);
  });
});

describe("what gets read aloud", () => {
  it("uses speech_text, not the LaTeX chat text", () => {
    expect(
      spokenTextFor({ text: "So $2x = 14$", speech_text: "So two x equals fourteen." }),
    ).toBe("So two x equals fourteen.");
  });

  it("cleans the chat text only when speech_text is missing", () => {
    const spoken = spokenTextFor({ text: "So $\\frac{14}{2} = 7$ and **done**", speech_text: null });
    expect(spoken).toBe("So 14 over 2 equals 7 and done");
    expect(spoken).not.toMatch(/[$\\{}*]/);
  });

  it("converts common LaTeX to words", () => {
    expect(latexToWords("3x + 2y = 12")).toBe("3x plus 2y equals 12");
    expect(latexToWords("x - y = 4")).toBe("x minus y equals 4");
    expect(latexToWords("x^2 \\times 3")).toBe("x squared times 3");
    expect(cleanForSpeech("")).toBe("");
  });
});
