/**
 * Each personality has its own voice, the voice never changes by itself mid-lesson, and the
 * settings say which voice is really speaking.
 */
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { assignVoices, SpeechPlayer, setPreferredVoiceURI, type UtteranceConstructor } from "../speech-synthesis";
import { useNarrator } from "../use-narrator";
import { updateVoiceSettings } from "../voice-settings";
import { FakeSynth, FakeUtterance, installSpeechFakes, voice } from "./fakes";

const mocks = vi.hoisted(() => ({ GET: vi.fn(), failNatural: { value: true } }));
vi.mock("@/lib/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api/client")>();
  return { ...actual, api: { GET: mocks.GET } };
});
// The natural engine: a fake that can't produce a clip (or plays one at once).
vi.mock("../natural-speech", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../natural-speech")>();
  class FakeNatural {
    speak(_request: unknown, cb: { onStart: () => void; onDone: () => void; onFail: (from: number) => void }) {
      if (mocks.failNatural.value) queueMicrotask(() => cb.onFail(0));
      else queueMicrotask(() => {
        cb.onStart();
        cb.onDone();
      });
      return true;
    }
    prefetch() {}
    stop() {}
    dispose() {}
  }
  return { ...actual, NaturalSpeech: FakeNatural };
});

const WINDOWS = [
  voice("Microsoft David - English (United States)", "en-US", { localService: true, default: true }),
  voice("Microsoft Zira - English (United States)", "en-US", { localService: true }),
  voice("Microsoft Mark - English (United States)", "en-US", { localService: true }),
  voice("Microsoft Hazel - English (United Kingdom)", "en-GB", { localService: true }),
  voice("Microsoft George - English (United Kingdom)", "en-GB", { localService: true }),
  voice("Microsoft Susan - English (United Kingdom)", "en-GB", { localService: true }),
];
const PERSONALITIES = ["supportive_friend", "playful_savage", "juicy_gossip", "professional_teacher", "exam_focused"];

const CATALOG = {
  available: true,
  provider: "kokoro",
  reason: null,
  loaded: true,
  voices: [
    { voice_id: "af_heart", name: "Heart", description: "Warm American woman", language: "en" },
    { voice_id: "af_nicole", name: "Nicole", description: "Soft, close-up American woman", language: "en" },
  ],
  defaults: [
    { personality: "supportive_friend", voice_id: "af_heart", rate: 0.97 },
    { personality: "juicy_gossip", voice_id: "af_nicole", rate: 1.05 },
  ],
};
const ok = <T,>(data: T) => Promise.resolve({ data, error: undefined, response: new Response(null, { status: 200 }) });

describe("one browser voice per personality", () => {
  it("gives every personality a different installed speaker, by gender and accent", () => {
    const picked = assignVoices(WINDOWS);
    const names = PERSONALITIES.map((p) => picked[p]?.name ?? "");
    expect(new Set(names).size).toBe(5); // not Microsoft David for everyone
    expect(picked.supportive_friend?.name).toMatch(/Zira/);
    expect(picked.professional_teacher?.lang).toBe("en-GB");
    expect(picked.professional_teacher?.name).toMatch(/Hazel|Susan/);
    expect(picked.juicy_gossip?.name).toMatch(/Hazel|Susan/);
    expect(picked.playful_savage?.name).toMatch(/David|Mark/);
    expect(picked.exam_focused?.name).toMatch(/George/);
  });

  it("shares a voice when the browser has only one, and is the same for the same list", () => {
    const only = [voice("Microsoft David - English (United States)", "en-US")];
    expect(new Set(PERSONALITIES.map((p) => assignVoices(only)[p]?.name)).size).toBe(1);
    expect(assignVoices([...WINDOWS].reverse()).juicy_gossip?.name).toBe(assignVoices(WINDOWS).juicy_gossip?.name);
  });

  it("speaks with the personality's own speaker, keeping its rate and pitch; a voice the student picked wins", () => {
    const synth = new FakeSynth();
    synth.voices = WINDOWS;
    const player = new SpeechPlayer(synth, FakeUtterance as unknown as UtteranceConstructor, { onChange: vi.fn(), onError: vi.fn() });
    player.speak("a", "Hello there.", undefined, { rate: 1.12, pitch: 1.32, personality: "exam_focused" });
    expect(synth.spoken[0].voice?.name).toMatch(/George/);
    expect([synth.spoken[0].rate, (synth.spoken[0] as unknown as { pitch: number }).pitch]).toEqual([1.12, 1.32]);
    setPreferredVoiceURI(WINDOWS[1].voiceURI);
    player.speak("b", "Hello there.", undefined, { personality: "exam_focused" });
    expect(synth.spoken.at(-1)?.voice?.name).toMatch(/Zira/);
    setPreferredVoiceURI(null);
  });
});

describe("the voice never changes by itself mid-lesson", () => {
  let speech: ReturnType<typeof installSpeechFakes>;
  beforeEach(() => {
    window.localStorage.clear();
    speech = installSpeechFakes();
    speech.synth.voices = WINDOWS;
    mocks.failNatural.value = true;
  });
  afterEach(() => {
    speech.uninstall();
    vi.useRealTimers();
  });

  async function narrator(catalog: Promise<unknown> = ok(CATALOG)) {
    mocks.GET.mockReset().mockImplementation(() => catalog);
    const hook = renderHook(() => useNarrator());
    await act(async () => void (await Promise.resolve()));
    return hook;
  }

  // First: the server's catalog is cached for the page, so this one must run before it is known.
  it("a natural voice that turns up after the lesson started doesn't take over", async () => {
    let arrive: (value: unknown) => void = () => {};
    const { result } = await narrator(new Promise((r) => (arrive = r)));
    await act(async () => void result.current.speak("l1", { text: "Hello.", personality: "exam_focused", tone: "neutral" }));
    expect(speech.synth.spoken.at(-1)?.voice?.name).toMatch(/George/);
    await act(async () => arrive({ data: CATALOG, error: undefined, response: new Response(null, { status: 200 }) }));
    await act(async () => void result.current.speak("l2", { text: "Still me.", personality: "exam_focused", tone: "neutral" }));
    expect(speech.synth.spoken.at(-1)?.text).toBe("Still me.");
    expect(result.current.mode).toBe("browser");
    expect(result.current.diagnose("exam_focused")).toMatchObject({
      voice: expect.stringMatching(/George/),
      provider: "Browser fallback",
      reason: "local synthesis not reachable",
    });
  });

  it("a natural line that can't be made is shown as text with reading time, never in another voice", async () => {
    const { result } = await narrator();
    expect(result.current.diagnose("juicy_gossip")).toMatchObject({ voice: "Nicole", provider: "Kokoro", status: "Ready" });
    for (const id of ["l1", "l2"]) {
      const done = vi.fn();
      await act(async () => void result.current.speak(id, { text: "So there's this queen called the nucleus.", personality: "juicy_gossip", tone: "playful" }, { onDone: done }));
      await act(async () => void (await new Promise((r) => setTimeout(r, 3200))));
      expect(done).toHaveBeenCalledWith(false);
    }
    expect(speech.synth.spoken).toHaveLength(0); // the browser's voice never stepped in
    expect(result.current.failing).toBe(true);
    expect(result.current.diagnose("juicy_gossip").status).toMatch(/Not responding/);
  }, 12000);

  it("reports Active once the natural voice has really spoken", async () => {
    mocks.failNatural.value = false;
    const { result } = await narrator();
    await act(async () => void result.current.speak("l1", { text: "Hello.", personality: "supportive_friend", tone: "neutral" }));
    await act(async () => void (await Promise.resolve()));
    expect(result.current.diagnose("supportive_friend")).toMatchObject({ voice: "Heart", provider: "Kokoro", status: "Active" });
  });

  it("Smooth mode is the student's choice, and says so", async () => {
    const { result } = await narrator();
    await act(async () => updateVoiceSettings({ engine: "browser" }));
    await act(async () => void (await new Promise((r) => setTimeout(r, 5))));
    await act(async () => void result.current.speak("l1", { text: "Hello.", personality: "supportive_friend", tone: "neutral" }));
    expect(speech.synth.spoken.at(-1)?.voice?.name).toMatch(/Zira/);
    expect(result.current.diagnose("supportive_friend")).toMatchObject({
      mode: "smooth",
      voice: expect.stringMatching(/Zira/),
      provider: "Browser (Smooth mode)",
      status: "Active",
      reason: "Smooth mode chosen",
    });
  });
});
