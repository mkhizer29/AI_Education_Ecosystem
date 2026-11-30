/**
 * Browser text-to-speech (`speechSynthesis`) for instructor replies.
 *
 * `SpeechPlayer` plays one message at a time: starting a new message stops the previous one,
 * so audio never overlaps. Long replies are split into sentence-sized chunks because some
 * browsers silently stop long utterances. Voices load asynchronously in Chromium, so the
 * voice is chosen when playback starts, preferring an enhanced English voice when available.
 */

export const DEFAULT_SPEECH_LANG = "en-GB";
export const DEFAULT_SPEECH_RATE = 1;
const MAX_CHUNK = 220;

export interface SynthesisLike {
  speak(utterance: SpeechSynthesisUtterance): void;
  cancel(): void;
  getVoices(): SpeechSynthesisVoice[];
  addEventListener?(type: "voiceschanged", listener: () => void): void;
  removeEventListener?(type: "voiceschanged", listener: () => void): void;
}
export type UtteranceConstructor = new (text: string) => SpeechSynthesisUtterance;

export function getSpeechSynthesis(
  scope: unknown = typeof window === "undefined" ? undefined : window,
): { synth: SynthesisLike; Utterance: UtteranceConstructor } | null {
  if (!scope) return null;
  const w = scope as { speechSynthesis?: SynthesisLike; SpeechSynthesisUtterance?: unknown };
  if (!w.speechSynthesis || typeof w.SpeechSynthesisUtterance !== "function") return null;
  return { synth: w.speechSynthesis, Utterance: w.SpeechSynthesisUtterance as UtteranceConstructor };
}

/** Prefer enhanced voices among language matches, then locale and local availability. */
export function pickVoice(
  voices: readonly SpeechSynthesisVoice[],
  lang: string = DEFAULT_SPEECH_LANG,
): SpeechSynthesisVoice | null {
  const norm = (l: string) => l.replace("_", "-").toLowerCase();
  const wanted = norm(lang);
  const base = wanted.split("-")[0];
  const score = (v: SpeechSynthesisVoice) => {
    const l = norm(v.lang);
    let s = 0;
    if (l === wanted) s += 4;
    else if (l.startsWith(`${base}-`) || l === base) s += 2;
    else return -1;
    if (/natural|neural|premium|enhanced|online/i.test(v.name)) s += 20;
    else if (/^Google/i.test(v.name)) s += 8;
    if (v.localService) s += 1;
    if (v.default) s += 0.5;
    return s;
  };
  let best: SpeechSynthesisVoice | null = null;
  let bestScore = -1;
  for (const v of voices) {
    const s = score(v);
    if (s > bestScore) {
      best = v;
      bestScore = s;
    }
  }
  return best;
}

/** Split text into sentence-sized pieces (≤ ~220 chars) for reliable playback. */
export function splitForSpeech(text: string, max = MAX_CHUNK): string[] {
  const sentences = text.replace(/\s+/g, " ").trim().match(/[^.!?;:]+[.!?;:]*\s*/g) ?? [];
  const chunks: string[] = [];
  let current = "";
  for (const raw of sentences) {
    const sentence = raw.trim();
    if (!sentence) continue;
    if (sentence.length > max) {
      if (current) chunks.push(current);
      current = "";
      for (let i = 0; i < sentence.length; i += max) chunks.push(sentence.slice(i, i + max).trim());
      continue;
    }
    if (current && current.length + 1 + sentence.length > max) {
      chunks.push(current);
      current = sentence;
    } else {
      current = current ? `${current} ${sentence}` : sentence;
    }
  }
  if (current) chunks.push(current);
  return chunks.filter(Boolean);
}

export interface PlayerCallbacks {
  /** ID of the message being spoken, or null when playback stops or finishes. */
  onChange: (speakingId: string | null) => void;
  onError: (message: string) => void;
}

export class SpeechPlayer {
  private token = 0;
  private speakingId: string | null = null;
  private voices: SpeechSynthesisVoice[] = [];
  private readonly onVoicesChanged = () => {
    this.voices = this.synth.getVoices();
  };

  constructor(
    private readonly synth: SynthesisLike,
    private readonly Utterance: UtteranceConstructor,
    private readonly callbacks: PlayerCallbacks,
    private readonly options: { lang?: string; rate?: number } = {},
  ) {
    this.voices = synth.getVoices();
    synth.addEventListener?.("voiceschanged", this.onVoicesChanged);
  }

  get currentId(): string | null {
    return this.speakingId;
  }

  /** Speak `text` for message `id`, stopping anything already playing. False if nothing to say. */
  speak(id: string, text: string): boolean {
    const chunks = splitForSpeech(text);
    this.stopInternal();
    if (chunks.length === 0) return false;

    const token = ++this.token;
    const lang = this.options.lang ?? DEFAULT_SPEECH_LANG;
    if (this.voices.length === 0) this.voices = this.synth.getVoices();
    let selectedVoice: SpeechSynthesisVoice | undefined;
    try {
      const uri = JSON.parse(localStorage.getItem("aurora-studio-voice") ?? "null");
      selectedVoice = this.voices.find(v => v.voiceURI === uri && v.lang.split(/[-_]/)[0] === lang.split(/[-_]/)[0]);
    } catch { /* Browser storage may be disabled. */ }
    const voice = selectedVoice ?? pickVoice(this.voices, lang);
    this.setSpeaking(id);

    chunks.forEach((chunk, index) => {
      const u = new this.Utterance(chunk);
      u.lang = voice?.lang ?? lang;
      if (voice) u.voice = voice;
      u.rate = this.options.rate ?? DEFAULT_SPEECH_RATE;
      u.onend = () => {
        if (token === this.token && index === chunks.length - 1) this.setSpeaking(null);
      };
      u.onerror = (event: SpeechSynthesisErrorEvent) => {
        if (token !== this.token) return;
        // "interrupted"/"canceled" happen when we stop or replace playback on purpose.
        if (event.error === "interrupted" || event.error === "canceled") return;
        this.token++;
        this.synth.cancel();
        this.setSpeaking(null);
        this.callbacks.onError(event.error || "synthesis-failed");
      };
      try {
        this.synth.speak(u);
      } catch (err) {
        if (token !== this.token) return;
        this.token++;
        this.setSpeaking(null);
        this.callbacks.onError(err instanceof Error ? err.message : "synthesis-failed");
      }
    });
    return true;
  }

  stop(): void {
    this.stopInternal();
  }

  dispose(): void {
    this.stopInternal();
    this.synth.removeEventListener?.("voiceschanged", this.onVoicesChanged);
  }

  private stopInternal() {
    this.token++;
    this.synth.cancel(); // also clears anything a browser left queued
    this.setSpeaking(null);
  }

  private setSpeaking(id: string | null) {
    if (this.speakingId === id) return;
    this.speakingId = id;
    this.callbacks.onChange(id);
  }
}
