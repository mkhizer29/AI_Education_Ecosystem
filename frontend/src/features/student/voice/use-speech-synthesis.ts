"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

import { getSpeechSynthesis, SpeechPlayer } from "./speech-synthesis";

const noopSubscribe = () => () => {};

/**
 * Read-aloud for instructor messages. One message plays at a time; playback is cancelled on
 * unmount (e.g. lesson change). `speakingId` is the message currently being read.
 */
export function useSpeechSynthesis(options: { lang?: string; rate?: number } = {}) {
  const supported = useSyncExternalStore(
    noopSubscribe,
    () => getSpeechSynthesis() !== null,
    () => false,
  );
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const playerRef = useRef<SpeechPlayer | null>(null);
  const { lang, rate } = options;

  const player = useCallback((): SpeechPlayer | null => {
    if (playerRef.current) return playerRef.current;
    const api = getSpeechSynthesis();
    if (!api) return null;
    playerRef.current = new SpeechPlayer(
      api.synth,
      api.Utterance,
      { onChange: setSpeakingId, onError: setError },
      { lang, rate },
    );
    return playerRef.current;
  }, [lang, rate]);

  useEffect(
    () => () => {
      playerRef.current?.dispose();
      playerRef.current = null;
    },
    [],
  );

  /** Speak `text` for message `id` (stops anything playing). False if it couldn't start. */
  const speak = useCallback(
    (
      id: string,
      text: string,
      onDone?: (succeeded?: boolean) => void,
      tone?: { rate?: number; pitch?: number; personality?: string; tone?: string },
      events?: { language?: "ur-PK"; onStart?: () => void; onProgress?: (share: number) => void },
    ): boolean => {
      const p = player();
      if (!p) {
        setError("unsupported");
        return false;
      }
      setError(null);
      return p.speak(id, text, onDone, tone, events);
    },
    [player],
  );

  const stop = useCallback(() => {
    playerRef.current?.stop();
  }, []);

  const clearError = useCallback(() => setError(null), []);

  return { supported, speakingId, error, speak, stop, clearError };
}
