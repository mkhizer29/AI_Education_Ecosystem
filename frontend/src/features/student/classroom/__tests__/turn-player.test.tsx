import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ChatMessage } from "@/lib/api/types";

import type { NarrationCallbacks } from "../../voice/use-narrator";
import { CAPTION_CHARS, WRITE_GRACE_MS, beatsOf, captionsOf, sentenceAt, sentencesOf, useTurnPlayer } from "../turn-player";

const speak = (beat: number, text: string, over: object = {}) => ({
  type: "speak",
  event_id: `ev_${beat}`,
  beat,
  text,
  speech_text: text,
  tone: "playful",
  gesture: "explain",
  pause_after_ms: 0,
  ...over,
});
const write = (beat: number, action_id: string) => ({ type: "write_board", event_id: `ev_w${action_id}`, beat, action_id, gesture: "write" });

const MESSAGE = {
  message_id: "msg_0000000000000001",
  session_id: "ses_0123456789abcdef",
  role: "instructor",
  text: "",
  whiteboard_actions: [],
  created_at: "2026-12-01T09:00:00Z",
  tutor: {
    personality: "juicy_gossip",
    events: [
      speak(0, "Girl, sit down. Wait till you hear this."),
      speak(1, "This is the nucleus. She runs the place.", { pause_after_ms: 400 }),
      write(1, "wb_001"),
      write(1, "wb_002"),
      speak(2, "So who supplies the energy?"),
      write(2, "wb_003"),
    ],
  },
} as unknown as ChatMessage;

let spoken: { id: string; tone: string; cb: NarrationCallbacks }[] = [];
let stops = 0;

function setup(voiceOn = true) {
  return renderHook(
    ({ on }: { on: boolean }) =>
      useTurnPlayer({
        speak: (id, line, cb) => {
          spoken.push({ id, tone: line.tone, cb });
          return true;
        },
        stopSpeech: () => {
          stops += 1;
        },
        voiceOn: on,
      }),
    { initialProps: { on: voiceOn } },
  );
}
const tick = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

beforeEach(() => {
  vi.useFakeTimers();
  spoken = [];
  stops = 0;
});
afterEach(() => vi.useRealTimers());

describe("bilingual lesson replay", () => {
  const unit = (id: string) => ({
    ...MESSAGE,
    tutor: { ...MESSAGE.tutor!, unit_id: id, lesson_states: ["EXPLAIN", "ASK"],
      events: [...MESSAGE.tutor!.events, { type: "ask_question", question: { choices: [] } }] },
  } as unknown as ChatMessage);

  it.each(["unit_sle_scaling", "unit_cell_energy_demand"])("adds one Urdu explanation before the same question for %s", (id) => {
    const message = unit(id);
    const english = beatsOf(message);
    const mixed = beatsOf(message, true);
    expect(mixed.filter((b) => b.language)).toHaveLength(1);
    expect(mixed.at(-2)?.speak?.text).toMatch(/[ء-ی]/);
    expect(mixed.at(-1)).toEqual(english.at(-1));
    expect(mixed.flatMap((b) => b.board)).toEqual(english.flatMap((b) => b.board));
    expect(beatsOf(message, true)).toEqual(mixed);
  });

  it("keeps unsupported units and assessment-only turns in English", () => {
    const unknown = unit("unit_unknown");
    expect(beatsOf(unknown, true)).toEqual(beatsOf(unknown));
    const quiz = unit("unit_sle_scaling");
    quiz.tutor!.lesson_states = ["ASK", "WAIT_FOR_ANSWER"];
    expect(beatsOf(quiz, true)).toEqual(beatsOf(quiz));
  });
});

describe("subtitles", () => {
  it("splits sentences but never inside maths", () => {
    expect(sentencesOf("So $x. Y$ is 3. Then add! Why? Because.")).toEqual(["So $x. Y$ is 3.", "Then add!", "Why?", "Because."]);
    expect(sentencesOf("The speed is 3.5 m/s. Good.")).toEqual(["The speed is 3.5 m/s.", "Good."]);
  });

  it("cuts subtitles into cues of at most two lines, at a clause if it can, never inside maths", () => {
    const long =
      "And these are mitochondria, the small oval parts with folds inside, where aerobic respiration happens, releasing energy from glucose for the cell to use.";
    const cues = captionsOf(`Short one. ${long}`);
    expect(cues[0]).toBe("Short one.");
    expect(cues.slice(1).join(" ")).toBe(long);
    expect(cues.every((c) => c.length <= CAPTION_CHARS)).toBe(true);
    expect(cues[1].endsWith(",")).toBe(true);
    const maths = captionsOf(`Try ${"$x + y = 10$ and ".repeat(5)}check both of them in the two equations please.`);
    expect(maths.every((c) => (c.match(/\$/g) ?? []).length % 2 === 0)).toBe(true);
  });
  it("finds the sentence for how much has been said", () => {
    const s = ["aaaa", "bbbb", "cc"];
    expect([0, 0.3, 0.45, 0.85, 1].map((x) => sentenceAt(s, x))).toEqual([0, 0, 1, 2, 2]);
  });
});

describe("voice, board and subtitles stay together", () => {
  it("writes a beat's board items only once its sound has started, and moves on when it ends", async () => {
    const { result } = setup();
    act(() => result.current.play(MESSAGE));
    expect(spoken.map((s) => s.id)).toEqual(["msg_0000000000000001#0"]);
    expect(result.current.playback).toMatchObject({ beat: 0, preparing: true, talking: false });
    act(() => spoken[0].cb.onStart?.());
    expect(result.current.playback).toMatchObject({ preparing: false, talking: true });
    act(() => spoken[0].cb.onProgress?.(0.6));
    expect(result.current.playback?.sentence).toBe(1);
    act(() => spoken[0].cb.onDone?.(true));
    await tick(250);
    expect(result.current.playback?.beat).toBe(1);

    await tick(800); // the voice is still being prepared: nothing is written yet
    expect(result.current.playback?.revealed).toEqual([]);
    act(() => spoken[1].cb.onStart?.());
    await tick(300);
    expect(result.current.playback?.revealed).toEqual(["wb_001"]);
    expect(result.current.playback?.cue).toBe("write");
    await tick(2000);
    expect(result.current.playback?.revealed).toEqual(["wb_001", "wb_002"]);
  });

  it("never freezes the board waiting for a slow voice", async () => {
    const { result } = setup();
    act(() => result.current.play(MESSAGE, 1));
    expect(result.current.playback).toMatchObject({ beat: 1, preparing: true });
    await tick(WRITE_GRACE_MS + 300); // no sound yet: the tutor writes anyway
    expect(result.current.playback?.revealed).toEqual(["wb_001"]);
    expect(result.current.playback?.talking).toBe(true);
  });

  it("holds the pause a beat asks for", async () => {
    const { result } = setup();
    act(() => result.current.play(MESSAGE, 1));
    act(() => spoken[0].cb.onStart?.());
    act(() => spoken[0].cb.onDone?.(true));
    await tick(300);
    expect(result.current.playback?.beat).toBe(1);
    await tick(400);
    expect(result.current.playback?.beat).toBe(2);
  });

  it("never cuts off a long line that is still being said", async () => {
    const long = { ...MESSAGE, tutor: { ...MESSAGE.tutor!, events: [speak(0, "word ".repeat(80)), speak(1, "Next.")] } } as unknown as ChatMessage;
    const { result } = setup();
    act(() => result.current.play(long));
    act(() => spoken[0].cb.onStart?.());
    await tick(30000); // 80 words take about 30 s
    expect(result.current.playback?.beat).toBe(0);
  });

  it("carries on if the voice never reports that it finished", async () => {
    const { result } = setup();
    act(() => result.current.play(MESSAGE));
    await tick(60000);
    expect(result.current.playback!.beat).toBeGreaterThan(0);
  });

  it("without sound, beats are paced by reading time and end by themselves", async () => {
    const { result } = setup(false);
    act(() => result.current.play(MESSAGE));
    await tick(20000);
    expect(spoken).toHaveLength(0);
    expect(result.current.playing).toBe(false);
    expect(result.current.playback?.revealed).toBeNull();
  });
});

describe("controls", () => {
  it("pauses in place and resumes the same beat", async () => {
    const { result } = setup();
    act(() => result.current.play(MESSAGE));
    act(() => result.current.nextBeat());
    act(() => spoken[1].cb.onStart?.());
    act(() => result.current.pause());
    expect(result.current.paused).toBe(true);
    act(() => spoken[1].cb.onDone?.(true)); // late callback from the stopped voice
    await tick(20000);
    expect(result.current.playback?.beat).toBe(1);
    act(() => result.current.resume());
    expect(result.current.paused).toBe(false);
    expect(spoken[2].id).toContain("#1");
  });

  it("goes back and on, showing exactly the board that beat starts from", async () => {
    const { result } = setup();
    act(() => result.current.play(MESSAGE, 2));
    expect(result.current.playback?.revealed).toEqual(["wb_001", "wb_002"]);
    act(() => result.current.previousBeat());
    expect(result.current.playback).toMatchObject({ beat: 1, revealed: [] });
    act(() => result.current.nextBeat());
    act(() => result.current.nextBeat());
    expect(result.current.playing).toBe(false);
  });

  it("says this beat again once it is under way", async () => {
    const { result } = setup();
    act(() => result.current.play(MESSAGE, 1));
    act(() => spoken[0].cb.onStart?.());
    act(() => spoken[0].cb.onProgress?.(0.8));
    act(() => result.current.previousBeat());
    expect(result.current.playback?.beat).toBe(1);
    expect(spoken).toHaveLength(2);
  });

  it("skipping stops the voice and shows everything", () => {
    const { result } = setup();
    act(() => result.current.play(MESSAGE));
    const before = stops;
    act(() => result.current.skip());
    expect(stops).toBeGreaterThan(before);
    expect(result.current.playing).toBe(false);
    expect(result.current.playback?.revealed).toBeNull();
  });

  it("muting mid-beat keeps the place and finishes silently, without saying anything twice", async () => {
    const { result, rerender } = setup();
    act(() => result.current.play(MESSAGE));
    act(() => spoken[0].cb.onStart?.());
    rerender({ on: false });
    expect(result.current.playback?.beat).toBe(0);
    await tick(20000);
    expect(spoken).toHaveLength(1);
    expect(result.current.playing).toBe(false);
  });
});
