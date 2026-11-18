/**
 * Test doubles for the browser speech APIs (jsdom has neither). They record what the code
 * under test does and let a test play the browser's part (results, errors, end events).
 */
import type {
  RecognitionErrorEventLike,
  RecognitionLike,
  RecognitionResultEventLike,
} from "../speech-recognition";

export class FakeRecognition implements RecognitionLike {
  static instances: FakeRecognition[] = [];
  static get last(): FakeRecognition {
    const r = FakeRecognition.instances.at(-1);
    if (!r) throw new Error("No recognition was created");
    return r;
  }

  lang = "";
  continuous = true;
  interimResults = false;
  maxAlternatives = 0;
  onstart: ((event: unknown) => void) | null = null;
  onresult: ((event: RecognitionResultEventLike) => void) | null = null;
  onerror: ((event: RecognitionErrorEventLike) => void) | null = null;
  onend: ((event: unknown) => void) | null = null;
  startCalls = 0;
  stopCalls = 0;
  abortCalls = 0;
  throwOnStart: Error | null = null;

  constructor() {
    FakeRecognition.instances.push(this);
  }

  start() {
    this.startCalls++;
    if (this.throwOnStart) throw this.throwOnStart;
    this.onstart?.({});
  }
  stop() {
    this.stopCalls++;
  }
  abort() {
    this.abortCalls++;
  }

  /** Browser delivers results: [transcript, isFinal] pairs. */
  result(items: [string, boolean][], resultIndex = 0) {
    const results = items.map(([transcript, isFinal]) =>
      Object.assign([{ transcript }], { isFinal }),
    );
    this.onresult?.({ resultIndex, results });
  }
  error(code: string) {
    this.onerror?.({ error: code });
  }
  end() {
    this.onend?.({});
  }
}

export class FakeUtterance {
  lang = "";
  rate = 1;
  voice: SpeechSynthesisVoice | null = null;
  onend: (() => void) | null = null;
  onerror: ((event: { error: string }) => void) | null = null;
  constructor(public text: string) {}
}

export class FakeSynth {
  spoken: FakeUtterance[] = [];
  cancelCalls = 0;
  voices: SpeechSynthesisVoice[] = [];
  throwOnSpeak: Error | null = null;
  private listeners = new Set<() => void>();

  speak(u: SpeechSynthesisUtterance) {
    if (this.throwOnSpeak) throw this.throwOnSpeak;
    this.spoken.push(u as unknown as FakeUtterance);
  }
  cancel() {
    this.cancelCalls++;
  }
  getVoices() {
    return this.voices;
  }
  addEventListener(_type: "voiceschanged", listener: () => void) {
    this.listeners.add(listener);
  }
  removeEventListener(_type: "voiceschanged", listener: () => void) {
    this.listeners.delete(listener);
  }
  loadVoices(voices: SpeechSynthesisVoice[]) {
    this.voices = voices;
    this.listeners.forEach((l) => l());
  }
  /** Finish every queued utterance, as the browser would. */
  finishAll() {
    for (const u of this.spoken) u.onend?.();
  }
}

export function voice(name: string, lang: string, extra: Partial<SpeechSynthesisVoice> = {}) {
  return { name, lang, localService: false, default: false, voiceURI: name, ...extra } as
    SpeechSynthesisVoice;
}

/** Install fakes on `window`; returns the synth and an uninstall function. */
export function installSpeechFakes({ recognition = true, synthesis = true } = {}) {
  const w = window as unknown as Record<string, unknown>;
  FakeRecognition.instances = [];
  const synth = new FakeSynth();
  if (recognition) w.webkitSpeechRecognition = FakeRecognition;
  if (synthesis) {
    w.speechSynthesis = synth;
    w.SpeechSynthesisUtterance = FakeUtterance;
  }
  return {
    synth,
    uninstall() {
      delete w.webkitSpeechRecognition;
      delete w.SpeechRecognition;
      delete w.speechSynthesis;
      delete w.SpeechSynthesisUtterance;
    },
  };
}
