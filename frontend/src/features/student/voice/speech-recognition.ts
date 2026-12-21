/**
 * Browser speech-to-text (Web Speech API) for one push-to-talk question at a time.
 *
 * `SpeechRecognitionSession` wraps one recognition run: it reports interim words while the
 * student speaks, then delivers ONE final transcript (never empty, never repeated) or ONE
 * error, then ends. It never restarts itself, so the microphone is only used while the
 * student has asked to talk.
 *
 * Privacy: browsers implement this API differently. Chrome and Edge typically send the audio
 * to their vendor's online speech service; Safari may use Apple's servers or on-device
 * recognition. Audio is not stored by this app — only the final text is sent to our backend.
 */

export type RecognitionErrorKind =
  | "unsupported"
  | "permission-denied"
  | "no-speech"
  | "no-microphone"
  | "network"
  | "failed";

// Minimal structural types: TypeScript's DOM library doesn't ship the Web Speech
// recognition types, and Chromium exposes the constructor as `webkitSpeechRecognition`.
interface RecognitionAlternativeLike {
  transcript: string;
}
interface RecognitionResultLike {
  readonly isFinal: boolean;
  readonly length: number;
  [index: number]: RecognitionAlternativeLike;
}
export interface RecognitionResultEventLike {
  readonly resultIndex: number;
  readonly results: { readonly length: number; [index: number]: RecognitionResultLike };
}
export interface RecognitionErrorEventLike {
  readonly error: string;
  readonly message?: string;
}
export interface RecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: ((event: unknown) => void) | null;
  onresult: ((event: RecognitionResultEventLike) => void) | null;
  onerror: ((event: RecognitionErrorEventLike) => void) | null;
  onend: ((event: unknown) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
export type RecognitionConstructor = new () => RecognitionLike;

export const DEFAULT_RECOGNITION_LANG = "en-GB";

/** The browser's recognition constructor, or null when unsupported (e.g. Firefox). */
export function getRecognitionConstructor(
  scope: unknown = typeof window === "undefined" ? undefined : window,
): RecognitionConstructor | null {
  if (!scope) return null;
  const w = scope as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };
  const ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  return typeof ctor === "function" ? (ctor as RecognitionConstructor) : null;
}

/** Maps Web Speech error codes to the cases the UI explains. `null` = ignore (user abort). */
export function classifyRecognitionError(code: string): RecognitionErrorKind | null {
  switch (code) {
    case "not-allowed":
    case "service-not-allowed":
      return "permission-denied";
    case "no-speech":
      return "no-speech";
    case "audio-capture":
      return "no-microphone";
    case "network":
      return "network";
    case "language-not-supported":
      return "unsupported";
    case "aborted":
      return null;
    default:
      return "failed";
  }
}

export interface RecognitionCallbacks {
  /** The microphone is open and listening. */
  onListening?: () => void;
  /** Words heard so far (interim; may still change). */
  onInterim?: (text: string) => void;
  /** The final transcript — called at most once per session and never with empty text. */
  onFinal: (text: string) => void;
  /** Called at most once per session, instead of `onFinal`. */
  onError: (kind: RecognitionErrorKind, detail?: string) => void;
  /** Always called exactly once when the session is over (after final/error/cancel). */
  onEnd?: () => void;
}

export class SpeechRecognitionSession {
  private readonly recognition: RecognitionLike;
  private finalText = "";
  private interimText = "";
  private settled = false; // final or error already reported
  private ended = false;
  private cancelled = false;
  private stopRequested = false;

  constructor(
    Ctor: RecognitionConstructor,
    private readonly callbacks: RecognitionCallbacks,
    lang: string = DEFAULT_RECOGNITION_LANG,
  ) {
    const r = new Ctor();
    r.lang = lang;
    r.continuous = false; // one question per press; the browser ends after a pause
    r.interimResults = true;
    r.maxAlternatives = 1;
    r.onstart = () => {
      if (!this.cancelled) this.callbacks.onListening?.();
    };
    r.onresult = (event) => this.handleResult(event);
    r.onerror = (event) => this.handleError(event);
    r.onend = () => this.handleEnd();
    this.recognition = r;
  }

  start(): void {
    try {
      this.recognition.start();
    } catch (err) {
      // e.g. InvalidStateError if the browser thinks recognition is already running
      this.report("failed", err instanceof Error ? err.message : String(err));
      this.finish();
    }
  }

  /** Stop listening and deliver what was heard. */
  stop(): void {
    if (this.ended) return;
    this.stopRequested = true;
    try {
      this.recognition.stop();
    } catch {
      this.handleEnd();
    }
  }

  /** Stop listening and discard everything (lesson change, unmount, cancel). */
  cancel(): void {
    if (this.ended) return;
    this.cancelled = true;
    this.settled = true;
    try {
      this.recognition.abort();
    } catch {
      // ignore: we finish below either way
    }
    this.finish();
  }

  get isActive(): boolean {
    return !this.ended;
  }

  private handleResult(event: RecognitionResultEventLike) {
    if (this.cancelled || this.settled) return;
    let interim = "";
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const result = event.results[i];
      const transcript = result[0]?.transcript ?? "";
      if (result.isFinal) this.finalText += transcript;
      else interim += transcript;
    }
    this.interimText = interim;
    this.callbacks.onInterim?.(`${this.finalText}${interim}`.replace(/\s+/g, " ").trim());
  }

  private handleError(event: RecognitionErrorEventLike) {
    if (this.cancelled) return;
    const kind = classifyRecognitionError(event.error);
    if (kind === null) return; // "aborted": treated like a cancel, handled on end
    this.report(kind, event.message || event.error);
  }

  private handleEnd() {
    if (this.ended) return;
    if (!this.settled) {
      let text = this.finalText.replace(/\s+/g, " ").trim();
      // Some browsers end without marking the last words final when stopped by the user.
      if (!text && this.stopRequested) text = this.interimText.replace(/\s+/g, " ").trim();
      if (text) {
        this.settled = true;
        this.callbacks.onFinal(text);
      } else {
        this.report("no-speech");
      }
    }
    this.finish();
  }

  private report(kind: RecognitionErrorKind, detail?: string) {
    if (this.settled) return;
    this.settled = true;
    this.callbacks.onError(kind, detail);
  }

  private finish() {
    if (this.ended) return;
    this.ended = true;
    const r = this.recognition;
    r.onstart = r.onresult = r.onerror = r.onend = null;
    this.callbacks.onEnd?.();
  }
}
