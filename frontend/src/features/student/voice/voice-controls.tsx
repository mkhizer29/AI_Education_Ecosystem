"use client";

import type { RecognitionErrorKind } from "./speech-recognition";
import type { RecognitionStatus } from "./use-speech-recognition";

export const RECOGNITION_ERROR_TEXT: Record<RecognitionErrorKind, string> = {
  unsupported:
    "Voice input isn't available in this browser. Try Chrome, Edge or Safari — or type your question.",
  "permission-denied":
    "Microphone access is blocked. Allow the microphone for this site (the icon in the address bar), then try again.",
  "no-speech": "No speech was detected. Press the microphone and ask your question again.",
  "no-microphone":
    "No microphone was found, or it stopped working. Check that it's connected, then try again.",
  network:
    "Speech recognition needs an internet connection in this browser. Check your connection and try again.",
  failed: "Speech recognition stopped unexpectedly. Please try again, or type your question.",
};

const btn =
  "inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border px-3 py-2 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-500 disabled:cursor-not-allowed disabled:opacity-50";

function MicIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
    </svg>
  );
}

export function SpeakerIcon({ off = false }: { off?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M4 10v4h4l5 4V6L8 10H4z" />
      {off ? <path d="M17 9l4 6M21 9l-4 6" /> : <path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11" />}
    </svg>
  );
}

/** Microphone (push-to-talk toggle) and read-aloud switch, shown in the composer row. */
export function VoiceControls({
  recognitionSupported,
  recognitionStatus,
  micDisabled,
  onMicPress,
  synthesisSupported,
  autoSpeak,
  onAutoSpeakChange,
}: {
  recognitionSupported: boolean;
  recognitionStatus: RecognitionStatus;
  micDisabled: boolean;
  onMicPress: () => void;
  synthesisSupported: boolean;
  autoSpeak: boolean;
  onAutoSpeakChange: (on: boolean) => void;
}) {
  const listening = recognitionStatus === "listening";
  const processing = recognitionStatus === "processing";
  return (
    <>
      <button
        type="button"
        onClick={onMicPress}
        disabled={!recognitionSupported || micDisabled || processing}
        aria-pressed={listening}
        aria-label={listening ? "Stop listening and use what I said" : "Ask by voice"}
        title={
          !recognitionSupported
            ? "Voice input isn't supported in this browser"
            : listening
              ? "Stop listening"
              : "Ask by voice"
        }
        className={`${btn} ${
          listening
            ? "border-red-300 bg-red-50 text-red-700 dark:border-red-800 dark:bg-red-950/50 dark:text-red-200"
            : "border-border text-foreground/80 hover:border-violet-300 hover:text-violet-700 dark:hover:text-violet-300"
        }`}
      >
        {listening ? (
          <span aria-hidden className="relative flex size-4 items-center justify-center">
            <span className="absolute size-3 animate-ping rounded-full bg-red-400/60 motion-reduce:animate-none" />
            <span className="size-2.5 rounded-full bg-red-500" />
          </span>
        ) : (
          <MicIcon />
        )}
        {listening ? "Stop" : processing ? "Processing…" : "Speak"}
      </button>
      <button
        type="button"
        role="switch"
        aria-checked={autoSpeak}
        onClick={() => onAutoSpeakChange(!autoSpeak)}
        disabled={!synthesisSupported}
        title={
          synthesisSupported
            ? "Read new replies aloud automatically"
            : "Spoken replies aren't supported in this browser"
        }
        className={`${btn} ${
          autoSpeak
            ? "border-violet-300 bg-violet-50 text-violet-800 dark:border-violet-800 dark:bg-violet-950/50 dark:text-violet-200"
            : "border-border text-foreground/80 hover:border-violet-300"
        }`}
      >
        <SpeakerIcon off={!autoSpeak} />
        Read aloud {autoSpeak ? "on" : "off"}
      </button>
    </>
  );
}

/** One line under the composer describing the current voice state, with its actions. */
export function VoiceStatus({
  recognitionSupported,
  recognitionStatus,
  interim,
  recognitionError,
  onCancelListening,
  onDismissRecognitionError,
  autoSending,
  onSendNow,
  onCancelAutoSend,
  speaking,
  onStopSpeaking,
  synthesisError,
  onDismissSynthesisError,
}: {
  recognitionSupported: boolean;
  recognitionStatus: RecognitionStatus;
  interim: string;
  recognitionError: RecognitionErrorKind | null;
  onCancelListening: () => void;
  onDismissRecognitionError: () => void;
  autoSending: boolean;
  onSendNow: () => void;
  onCancelAutoSend: () => void;
  speaking: boolean;
  onStopSpeaking: () => void;
  synthesisError: string | null;
  onDismissSynthesisError: () => void;
}) {
  const link = "font-medium underline-offset-2 hover:underline focus-visible:underline";

  if (recognitionStatus === "listening" || recognitionStatus === "processing") {
    return (
      <div role="status" aria-live="polite" className="rounded-lg bg-red-50 px-3 py-2 text-xs text-red-900 dark:bg-red-950/40 dark:text-red-100">
        <div className="flex items-center justify-between gap-2">
          <span className="font-medium">
            {recognitionStatus === "listening"
              ? "Listening… ask your question, then pause or press Stop."
              : "Processing what you said…"}
          </span>
          <button type="button" onClick={onCancelListening} className={link}>
            Cancel
          </button>
        </div>
        {interim && <p className="mt-1 italic opacity-90">“{interim}”</p>}
      </div>
    );
  }

  if (autoSending) {
    return (
      <div role="status" aria-live="polite" className="overflow-hidden rounded-lg bg-violet-50 text-xs text-violet-900 dark:bg-violet-950/50 dark:text-violet-100">
        <div className="flex items-center justify-between gap-2 px-3 py-2">
          <span>Sending your spoken question… edit the text to review it first.</span>
          <span className="flex shrink-0 gap-3">
            <button type="button" onClick={onSendNow} className={link}>
              Send now
            </button>
            <button type="button" onClick={onCancelAutoSend} className={link}>
              Cancel
            </button>
          </span>
        </div>
        <div className="voice-countdown h-0.5 bg-violet-500" />
      </div>
    );
  }

  if (recognitionError) {
    return (
      <div role="alert" className="flex items-start justify-between gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
        <span>{RECOGNITION_ERROR_TEXT[recognitionError]}</span>
        <button type="button" onClick={onDismissRecognitionError} className={`${link} shrink-0`}>
          Dismiss
        </button>
      </div>
    );
  }

  if (synthesisError) {
    return (
      <div role="alert" className="flex items-start justify-between gap-2 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
        <span>
          {synthesisError === "unsupported"
            ? "Spoken replies aren't supported in this browser. You can keep reading them in the chat."
            : "The reply couldn't be played aloud. You can keep reading it in the chat."}
        </span>
        <button type="button" onClick={onDismissSynthesisError} className={`${link} shrink-0`}>
          Dismiss
        </button>
      </div>
    );
  }

  if (speaking) {
    return (
      <div role="status" aria-live="polite" className="flex items-center justify-between gap-2 rounded-lg bg-violet-50 px-3 py-2 text-xs text-violet-900 dark:bg-violet-950/50 dark:text-violet-100">
        <span className="flex items-center gap-1.5">
          <SpeakerIcon /> Reading the reply aloud…
        </span>
        <button type="button" onClick={onStopSpeaking} className={link}>
          Stop audio
        </button>
      </div>
    );
  }

  if (!recognitionSupported) {
    return <p className="text-[11px] text-muted">{RECOGNITION_ERROR_TEXT.unsupported}</p>;
  }

  return (
    <p className="text-[11px] text-muted">
      Press <span className="font-medium">Speak</span> to ask by voice. Your words are turned into
      text by your browser&apos;s speech service before they&apos;re sent.
    </p>
  );
}
