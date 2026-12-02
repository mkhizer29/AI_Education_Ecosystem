/**
 * Natural narration from the backend (`POST /instructor/speech`): one line at a time, split into
 * sentence-sized clips so the first words start early, with later clips fetched ahead.
 *
 * Plays through `<audio>`; nothing overlaps (a new line stops the old one). Every failure ends in
 * `onFail`, so the caller can carry on without sound for the rest of that line.
 */
import { followMouth } from "./mouth";
import { splitForSpeech } from "./speech-synthesis";

export type Line = { text: string; personality: string; tone: string; language?: "ur-PK" };
/** `priority: "ahead"` = speculative prefetch: the server refuses it at once when it is busy. */
export type ClipRequest = Line & {
  voiceId: string | null;
  rate: number;
  priority?: "now" | "ahead";
  /** natural: the local voice. expressive: the acted cloud voice. */
  engine?: "natural" | "expressive";
};
/** Resolves to a WAV, or rejects. The signal aborts a fetch nobody waits for any more. */
export type FetchClip = (request: ClipRequest, signal: AbortSignal) => Promise<Blob>;

export const CLIP_CHARS = 150;
/**
 * How long to wait for a clip before giving up on the rest of the line (it is then shown as text,
 * with reading time: the voice never changes mid-lesson). The board keeps writing meanwhile.
 */
export const CLIP_WAIT_MS = 8000;
/** Clips kept for replays. Each is a few hundred KB of WAV: bounded so memory can't grow. */
const KEEP_CLIPS = 24;

export interface AudioLike {
  src: string;
  currentTime: number;
  duration: number;
  onended: (() => void) | null;
  onerror: (() => void) | null;
  ontimeupdate: (() => void) | null;
  play(): Promise<void>;
  pause(): void;
}

export type SpeakCallbacks = {
  /** The sound really started (use it to start writing on the board). */
  onStart: () => void;
  /** Share of the line said so far, 0-1. */
  onProgress: (share: number) => void;
  onDone: () => void;
  /** Couldn't be said from character `from` on (0 = not at all). */
  onFail: (from: number) => void;
};

export class NaturalSpeech {
  private clips = new Map<string, Promise<string>>();
  private urls = new Map<string, string>();
  private queue: { key: string; request: ClipRequest }[] = [];
  private busy = false;
  private token = 0;
  private audio: AudioLike | null = null;
  private unfollow: () => void = () => {};
  /** The line being said: aborted when it is stopped, so the server drops work nobody needs. */
  private abort = new AbortController();
  /** Why the last clip failed (e.g. "speech 503 speech_quota"), for the caller's fallback. */
  lastError: string | null = null;
  /** Prefetches: replaced (and aborted) by every new plan. */
  private ahead = new AbortController();

  constructor(
    private readonly fetchClip: FetchClip,
    private readonly makeAudio: () => AudioLike = () => new Audio() as unknown as AudioLike,
    private readonly waitMs: number = CLIP_WAIT_MS,
  ) {}

  private static key(r: ClipRequest) {
    // The voice is part of the key: a clip is never reused for another personality or voice.
    return [r.engine ?? "natural", r.voiceId ?? "", r.rate, r.personality, r.tone, r.text].join("|");
  }

  /** Clips of a line: the first sentence on its own (so it starts sooner), then longer pieces. */
  static chunks(text: string): string[] {
    const clean = text.replace(/\s+/g, " ").trim();
    const first = /^.{12,90}?[.!?](?=\s)/.exec(clean)?.[0];
    if (!first) return splitForSpeech(clean, CLIP_CHARS);
    return [first, ...splitForSpeech(clean.slice(first.length), CLIP_CHARS)];
  }

  private load(request: ClipRequest): Promise<string> {
    const key = NaturalSpeech.key(request);
    const existing = this.clips.get(key);
    if (existing) return existing;
    const signal = request.priority === "ahead" ? this.ahead.signal : this.abort.signal;
    const clip = this.fetchClip(request, signal).then((blob) => {
      const url = URL.createObjectURL(blob);
      this.urls.set(key, url);
      return url;
    });
    this.clips.set(key, clip);
    clip.catch((error: unknown) => {
      this.clips.delete(key); // a failed clip may be tried again later
      this.lastError = error instanceof Error ? error.message : String(error);
    });
    while (this.clips.size > KEEP_CLIPS) {
      const oldest = this.clips.keys().next().value as string;
      this.clips.delete(oldest);
      const url = this.urls.get(oldest);
      if (url) URL.revokeObjectURL(url);
      this.urls.delete(oldest);
    }
    return clip;
  }

  /**
   * Get the next line ready while this one is said: only its first clip, at low priority, and
   * replacing (aborting) any earlier plan. Unlimited look-ahead is what kept the CPU busy.
   */
  prefetch(requests: ClipRequest[]): void {
    this.ahead.abort();
    this.ahead = new AbortController();
    const next = requests[0];
    const first = next ? NaturalSpeech.chunks(next.text)[0] : undefined;
    this.queue = first ? [{ key: NaturalSpeech.key({ ...next, text: first }), request: { ...next, text: first, priority: "ahead" } }] : [];
    void this.pump();
  }

  private async pump() {
    if (this.busy) return;
    this.busy = true;
    try {
      let next = this.queue.shift();
      while (next) {
        // A refused prefetch (voice busy) is simply dropped; the line is fetched when it's needed.
        if (!this.clips.has(next.key)) await this.load(next.request).catch(() => {});
        next = this.queue.shift();
      }
    } finally {
      this.busy = false;
    }
  }

  speak(request: ClipRequest, cb: SpeakCallbacks): boolean {
    this.stop();
    const chunks = NaturalSpeech.chunks(request.text);
    if (chunks.length === 0) return false;
    const token = this.token;
    const total = chunks.reduce((n, c) => n + c.length, 0);
    let started = false;

    const run = async (index: number, before: number) => {
      if (token !== this.token) return;
      if (index >= chunks.length) {
        cb.onProgress(1);
        cb.onDone();
        return;
      }
      let url: string;
      try {
        const clip = this.load({ ...request, text: chunks[index] });
        if (index + 1 < chunks.length) void this.load({ ...request, text: chunks[index + 1] }).catch(() => {});
        url = await withTimeout(clip, this.waitMs);
      } catch {
        if (token === this.token) cb.onFail(before === 0 ? 0 : this.offset(chunks, index, request.text));
        return;
      }
      if (token !== this.token) return;
      const audio = this.makeAudio();
      this.audio = audio;
      audio.src = url;
      const fail = () => {
        if (token !== this.token) return;
        this.release();
        cb.onFail(before === 0 ? 0 : this.offset(chunks, index, request.text));
      };
      audio.ontimeupdate = () => {
        if (token !== this.token || !(audio.duration > 0)) return;
        cb.onProgress((before + chunks[index].length * Math.min(1, audio.currentTime / audio.duration)) / total);
      };
      audio.onended = () => {
        if (token !== this.token) return;
        this.release();
        void run(index + 1, before + chunks[index].length);
      };
      audio.onerror = fail;
      try {
        await audio.play();
      } catch {
        fail();
        return;
      }
      if (token !== this.token) return;
      this.unfollow = typeof HTMLAudioElement !== "undefined" && audio instanceof HTMLAudioElement ? followMouth(audio) : () => {};
      if (!started) {
        started = true;
        cb.onStart();
      }
    };
    void run(0, 0);
    return true;
  }

  private offset(chunks: string[], index: number, text: string): number {
    const at = text.replace(/\s+/g, " ").trim().indexOf(chunks[index]);
    return at < 0 ? 0 : at;
  }

  private release() {
    this.unfollow();
    this.unfollow = () => {};
    if (this.audio) {
      this.audio.onended = this.audio.onerror = this.audio.ontimeupdate = null;
      this.audio.pause();
      this.audio = null;
    }
  }

  /** Stop the line being said and cancel its pending requests. Fetched clips stay for a replay. */
  stop(): void {
    this.token += 1;
    this.release();
    this.abort.abort();
    this.abort = new AbortController();
  }

  dispose(): void {
    this.stop();
    this.queue = [];
    this.ahead.abort();
    this.ahead = new AbortController();
    for (const url of this.urls.values()) URL.revokeObjectURL(url);
    this.urls.clear();
    this.clips.clear();
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const id = setTimeout(() => reject(new Error("timeout")), ms);
    promise.then(
      (value) => {
        clearTimeout(id);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(id);
        reject(error instanceof Error ? error : new Error("clip failed"));
      },
    );
  });
}
