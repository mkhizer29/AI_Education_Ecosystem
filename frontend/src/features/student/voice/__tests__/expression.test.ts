import { describe, expect, it } from "vitest";

import { SpeechPlayer, type UtteranceConstructor } from "../speech-synthesis";
import { sentences, shapeSentence } from "../expression";
import { FakeSynth, FakeUtterance, voice } from "./fakes";

describe("the browser voice is shaped sentence by sentence", () => {
  it("keeps every word, in order", () => {
    const line = "Girl... WAIT. So there's this queen, right? The mitochondria!";
    expect(sentences(line).join(" ")).toBe(line);
  });

  it("lifts questions and exclamations, hushes a gossip's secret, jumps for disbelief", () => {
    expect(shapeSentence("The nucleus contains DNA.", "professional_teacher")).toEqual({ rate: 1, pitch: 0, volume: 1 });
    expect(shapeSentence("Which organelle is it?", "supportive_friend").pitch).toBeGreaterThan(0);
    expect(shapeSentence("Girl...", "juicy_gossip")).toMatchObject({ volume: 1 }); // never a whisper
    expect(shapeSentence("Girl...", "juicy_gossip").rate).toBeLessThan(1);
    expect(shapeSentence("EXCUSE ME?!", "playful_savage").pitch).toBeGreaterThan(0.2);
    expect(shapeSentence("The DRAMA.", "juicy_gossip").rate).toBeGreaterThan(1);
  });

  it("says a lesson line as separate sentences, each with its own pitch", () => {
    const synth = new FakeSynth();
    synth.voices = [voice("UK", "en-GB", { localService: true })];
    const player = new SpeechPlayer(synth, FakeUtterance as unknown as UtteranceConstructor, { onChange: () => {}, onError: () => {} });
    player.speak("a", "Girl... WAIT. Which one releases energy?", undefined, { rate: 1, pitch: 1.2, personality: "juicy_gossip", tone: "playful" });
    expect(synth.spoken.map((u) => u.text)).toEqual(["Girl...", "WAIT.", "Which one releases energy?"]);
    const pitches = synth.spoken.map((u) => (u as unknown as { pitch: number }).pitch);
    expect(new Set(pitches).size).toBeGreaterThan(1);
  });
});
