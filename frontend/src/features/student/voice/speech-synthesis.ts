/**
 * Browser text-to-speech (`speechSynthesis`) for instructor replies.
 *
 * `SpeechPlayer` plays one message at a time: starting a new message stops the previous one,
 * so audio never overlaps. Long replies are split into sentence-sized chunks because some
 * browsers silently stop long utterances. Voices load asynchronously in Chromium, so the
 * voice is chosen when playback starts, preferring a local English voice.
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

const VOICE_KEY = "classroom-tutor-voice";

/** The voice the student picked in the voice preview (a voiceURI), if any. */
export function preferredVoiceURI(): string | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage.getItem(VOICE_KEY);
  } catch {
    return null;
  }
}

export function setPreferredVoiceURI(uri: string | null): void {
  try {
    if (uri) localStorage.setItem(VOICE_KEY, uri);
    else localStorage.removeItem(VOICE_KEY);
  } catch {
    // Storage disabled: the automatic voice is used.
  }
}

/** Prefer the requested locale, then any English voice; local voices before network ones. */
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

  /**
   * Speak `text` for message `id`, stopping anything already playing. False if nothing to say.
   * `onDone` runs once when the text finishes or fails, never when playback is stopped on purpose.
   */
  speak(
    id: string,
    text: string,
    onDone?: (succeeded: boolean) => void,
    tone?: { rate?: number; pitch?: number },
    events: { language?: "ur-PK"; onStart?: () => void; onProgress?: (share: number) => void } = {},
  ): boolean {
    const chunks = splitForSpeech(text);
    this.stopInternal();
    if (chunks.length === 0) return false;

    const token = ++this.token;
    const lang = events.language ?? this.options.lang ?? DEFAULT_SPEECH_LANG;
    if (this.voices.length === 0) this.voices = this.synth.getVoices();
    const chosen = events.language ? null : preferredVoiceURI();
    const voice = this.voices.find((v) => chosen && v.voiceURI === chosen) ?? pickVoice(this.voices, lang);
    if (events.language && !voice) return false; // Text pacing when the requested language is unavailable.
    this.setSpeaking(id);
    const total = chunks.reduce((n, c) => n + c.length, 0);
    let said = 0;

    chunks.forEach((chunk, index) => {
      if (token !== this.token) return;
      const before = said;
      said += chunk.length;
      const u = new this.Utterance(chunk);
      u.lang = voice?.lang ?? lang;
      if (voice) u.voice = voice;
      u.rate = tone?.rate ?? this.options.rate ?? DEFAULT_SPEECH_RATE;
      if (tone?.pitch !== undefined) u.pitch = tone.pitch;
      u.onstart = () => {
        if (token !== this.token) return;
        if (index === 0) events.onStart?.();
        events.onProgress?.(before / total);
      };
      u.onboundary = (event: SpeechSynthesisEvent) => {
        if (token === this.token) events.onProgress?.((before + (event.charIndex ?? 0)) / total);
      };
      u.onend = () => {
        if (token === this.token && index === chunks.length - 1) {
          this.setSpeaking(null);
          onDone?.(true);
        }
      };
      u.onerror = (event: SpeechSynthesisErrorEvent) => {
        if (token !== this.token) return;
        // "interrupted"/"canceled" happen when we stop or replace playback on purpose.
        if (event.error === "interrupted" || event.error === "canceled") return;
        this.token++;
        this.synth.cancel();
        this.setSpeaking(null);
        this.callbacks.onError(event.error || "synthesis-failed");
        onDone?.(false);
      };
      try {
        this.synth.speak(u);
      } catch (err) {
        if (token !== this.token) return;
        this.token++;
        this.setSpeaking(null);
        this.callbacks.onError(err instanceof Error ? err.message : "synthesis-failed");
        onDone?.(false);
      }
    });
    return true;
  }

  stop(): void {
    this.stopInternal();
  }

  dispose(): void {
    if (this.speakingId !== null) this.stopInternal();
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
