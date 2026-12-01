"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import type { ChatMessage, TutorEvent } from "@/lib/api/types";

/**
 * Plays one adaptive tutor turn (docs/adaptive-tutor.md) beat by beat: say a line, write that
 * beat's board items while it is being said, cue the character (write / point / celebrate ...),
 * then stop and wait for the student.
 *
 * With read-aloud on, each beat is spoken and the next starts when speech ends; otherwise beats
 * are paced by their length. The parent shows the board up to `revealed` and drives the
 * character from `cue` / `tone` / `talking`. Students can pause, resume or skip at any time.
 */

/** Gestures the 3D rig understands (kept for the 3D renderer). */
export type AvatarGesture = "idle" | "write" | "point" | "nod";

type BoardEvent = Extract<TutorEvent, { action_id: string }>;
type SpeakEvent = Extract<TutorEvent, { type: "speak" }>;
type Beat = { speak: SpeakEvent | null; board: BoardEvent[] };

export type Playback = {
  messageId: string;
  beat: number;
  beats: number;
  /** Action IDs revealed so far; null once the whole turn is shown. */
  revealed: string[] | null;
  gesture: AvatarGesture;
  /** Raw lesson cue from the event (wave, explain, write, point, think, celebrate, ...). */
  cue: string;
  tone: string;
  talking: boolean;
  paused: boolean;
  caption: string;
};

type Speak = (
  id: string,
  text: string,
  onDone?: () => void,
  tone?: { rate?: number; pitch?: number },
) => boolean;

/** Each personality has its own voice; excited lines go faster and higher, serious ones lower. */
const VOICE: Record<string, { rate: number; pitch: number }> = {
  supportive_friend: { rate: 1.0, pitch: 1.1 },
  playful_savage: { rate: 1.1, pitch: 1.05 },
  juicy_gossip: { rate: 1.12, pitch: 1.2 },
  professional_teacher: { rate: 0.95, pitch: 1.0 },
  exam_focused: { rate: 1.05, pitch: 0.95 },
};
const TONE_SHIFT: Record<string, { rate: number; pitch: number }> = {
  celebrating: { rate: 0.08, pitch: 0.15 },
  playful: { rate: 0.06, pitch: 0.12 },
  encouraging: { rate: 0, pitch: 0.05 },
  curious: { rate: 0, pitch: 0.08 },
  serious: { rate: -0.05, pitch: -0.08 },
};

export function voiceFor(personality: string | undefined, tone: string | undefined) {
  const base = VOICE[personality ?? ""] ?? { rate: 1, pitch: 1 };
  const shift = TONE_SHIFT[tone ?? ""] ?? { rate: 0, pitch: 0 };
  return {
    rate: Math.min(1.4, Math.max(0.7, base.rate + shift.rate)),
    pitch: Math.min(1.6, Math.max(0.6, base.pitch + shift.pitch)),
  };
}

const READ_MS_PER_WORD = 300;
const MIN_BEAT_MS = 1300;
const MAX_BEAT_MS = 7000;

export function beatsOf(message: ChatMessage): Beat[] {
  const beats: Beat[] = [];
  for (const e of message.tutor?.events ?? []) {
    if (!("beat" in e) || typeof e.beat !== "number") continue;
    while (beats.length <= e.beat) beats.push({ speak: null, board: [] });
    if (e.type === "speak") beats[e.beat].speak = e;
    else if ("action_id" in e) beats[e.beat].board.push(e as BoardEvent);
  }
  return beats.filter((b) => b.speak || b.board.length > 0);
}

function cueOf(e: TutorEvent | null): string {
  return e && "gesture" in e && typeof e.gesture === "string" ? e.gesture : "idle";
}

export function gestureFor(cue: string): AvatarGesture {
  switch (cue) {
    case "write":
      return "write";
    case "point":
      return "point";
    case "wave":
    case "celebrate":
    case "encourage":
      return "nod";
    default:
      return "idle";
  }
}

function estimateMs(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.min(MAX_BEAT_MS, Math.max(MIN_BEAT_MS, words * READ_MS_PER_WORD));
}

export function useTurnPlayer({
  speak,
  stopSpeech,
  voiceOn,
}: {
  speak: Speak;
  stopSpeech: () => void;
  voiceOn: boolean;
}) {
  const [playback, setPlayback] = useState<Playback | null>(null);
  const run = useRef(0);
  const timers = useRef<number[]>([]);
  // What a resume needs: the message, its beats, the current beat and what is already written.
  const current = useRef<{ message: ChatMessage; beats: Beat[]; beat: number; shown: string[] } | null>(null);

  const clearTimers = () => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
  };
  const later = (ms: number, fn: () => void) => {
    timers.current.push(window.setTimeout(fn, ms));
  };

  const finish = useCallback((messageId: string) => {
    clearTimers();
    current.current = null;
    setPlayback((p) =>
      p && p.messageId === messageId
        ? { ...p, revealed: null, gesture: "idle", cue: "idle", talking: false, paused: false, caption: "" }
        : p,
    );
  }, []);

  const runFrom = useCallback(
    (message: ChatMessage, beats: Beat[], startBeat: number, shown: string[]) => {
      run.current += 1;
      const token = run.current;
      clearTimers();
      const id = message.message_id;

      const step = (i: number) => {
        if (token !== run.current) return;
        if (i >= beats.length) {
          finish(id);
          return;
        }
        current.current = { message, beats, beat: i, shown };
        const beat = beats[i];
        const speech = beat.speak?.speech_text ?? "";
        const est = estimateMs(speech || "");
        const cue = cueOf(beat.speak);
        setPlayback({
          messageId: id,
          beat: i,
          beats: beats.length,
          revealed: [...shown],
          gesture: gestureFor(cue),
          cue,
          tone: beat.speak?.tone ?? "neutral",
          talking: true,
          paused: false,
          caption: beat.speak?.text ?? "",
        });

        // Write this beat's board items while the line is being said.
        const gap = Math.min(1400, est / (beat.board.length + 1));
        beat.board.forEach((e, j) => {
          later(350 + j * gap, () => {
            if (token !== run.current || shown.includes(e.action_id)) return;
            shown.push(e.action_id);
            const boardCue = cueOf(e);
            setPlayback((p) =>
              p && p.messageId === id
                ? { ...p, revealed: [...shown], gesture: gestureFor(boardCue), cue: boardCue }
                : p,
            );
          });
        });

        let advanced = false;
        const next = () => {
          if (advanced || token !== run.current) return;
          advanced = true;
          for (const e of beat.board) if (!shown.includes(e.action_id)) shown.push(e.action_id);
          later(250, () => step(i + 1));
        };
        const tone = voiceFor(message.tutor?.personality, beat.speak?.tone);
        const spoke = voiceOn && speech ? speak(`${id}#${i}`, speech, next, tone) : false;
        // Safety net: never wait forever on a speech engine that drops its end event.
        later(spoke ? est * 2 + 4000 : est, next);
      };
      step(startBeat);
    },
    [finish, speak, voiceOn],
  );

  const play = useCallback(
    (message: ChatMessage) => {
      const beats = beatsOf(message);
      stopSpeech();
      if (beats.length === 0) {
        run.current += 1;
        clearTimers();
        current.current = null;
        setPlayback(null);
        return;
      }
      runFrom(message, beats, 0, []);
    },
    [runFrom, stopSpeech],
  );

  /** Pause mid-turn ("Wait"): stop talking and writing, keep the place. */
  const pause = useCallback(() => {
    if (!current.current) return;
    run.current += 1;
    clearTimers();
    stopSpeech();
    setPlayback((p) => (p ? { ...p, talking: false, paused: true, gesture: "idle", cue: "listen" } : p));
  }, [stopSpeech]);

  /** Resume from the start of the beat that was interrupted. */
  const resume = useCallback(() => {
    const c = current.current;
    if (!c) return;
    runFrom(c.message, c.beats, c.beat, c.shown);
  }, [runFrom]);

  const skip = useCallback(() => {
    run.current += 1;
    current.current = null;
    stopSpeech();
    setPlayback((p) =>
      p ? { ...p, revealed: null, gesture: "idle", cue: "idle", talking: false, paused: false, caption: "" } : p,
    );
    clearTimers();
  }, [stopSpeech]);

  useEffect(
    () => () => {
      run.current += 1;
      clearTimers();
    },
    [],
  );

  const playing = playback !== null && playback.revealed !== null;
  return { playback, playing, play, skip, pause, resume, paused: playing && (playback?.paused ?? false) };
}
