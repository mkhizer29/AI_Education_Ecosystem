"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

import {
  DEFAULT_RECOGNITION_LANG,
  getRecognitionConstructor,
  SpeechRecognitionSession,
  type RecognitionErrorKind,
} from "./speech-recognition";

export type RecognitionStatus = "idle" | "listening" | "processing" | "error";

const noopSubscribe = () => () => {};

/**
 * Push-to-talk speech recognition for React. `start()` must be called from a user action;
 * the session is cancelled automatically on unmount (e.g. when the lesson changes).
 */
export function useSpeechRecognition({
  onTranscript,
  lang = DEFAULT_RECOGNITION_LANG,
}: {
  /** Receives the final transcript once per session (never empty). */
  onTranscript: (text: string) => void;
  lang?: string;
}) {
  // false during server render; real support check after hydration.
  const supported = useSyncExternalStore(
    noopSubscribe,
    () => getRecognitionConstructor() !== null,
    () => false,
  );
  const [status, setStatus] = useState<RecognitionStatus>("idle");
  const [interim, setInterim] = useState("");
  const [error, setError] = useState<RecognitionErrorKind | null>(null);
  const sessionRef = useRef<SpeechRecognitionSession | null>(null);
  const onTranscriptRef = useRef(onTranscript);

  useEffect(() => {
    onTranscriptRef.current = onTranscript;
  }, [onTranscript]);

  useEffect(
    () => () => {
      sessionRef.current?.cancel();
      sessionRef.current = null;
    },
    [],
  );

  const start = useCallback(() => {
    if (sessionRef.current?.isActive) return; // one session at a time (no duplicates)
    const Ctor = getRecognitionConstructor();
    if (!Ctor) {
      setError("unsupported");
      setStatus("error");
      return;
    }
    setError(null);
    setInterim("");
    setStatus("listening");
    let failed = false;
    const session = new SpeechRecognitionSession(
      Ctor,
      {
        onListening: () => {
          if (sessionRef.current === session) setStatus("listening");
        },
        onInterim: (text) => setInterim(text),
        onFinal: (text) => {
          setInterim("");
          onTranscriptRef.current(text);
        },
        onError: (kind) => {
          failed = true;
          setInterim("");
          setError(kind);
        },
        onEnd: () => {
          if (sessionRef.current !== session) return; // cancelled: cancel() already reset state
          sessionRef.current = null;
          setStatus(failed ? "error" : "idle");
        },
      },
      lang,
    );
    sessionRef.current = session;
    session.start();
  }, [lang]);

  /** Finish listening and use what was heard. */
  const stop = useCallback(() => {
    const session = sessionRef.current;
    if (!session?.isActive) return;
    setStatus("processing");
    session.stop();
  }, []);

  /** Stop listening and discard the words. */
  const cancel = useCallback(() => {
    sessionRef.current?.cancel();
    sessionRef.current = null;
    setInterim("");
    setStatus("idle");
  }, []);

  const clearError = useCallback(() => {
    setError(null);
    setStatus((s) => (s === "error" ? "idle" : s));
  }, []);

  return { supported, status, interim, error, start, stop, cancel, clearError };
}
