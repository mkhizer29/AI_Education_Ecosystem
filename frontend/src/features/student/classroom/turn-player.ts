"use client";

import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";

import type { ChatMessage, TutorEvent } from "@/lib/api/types";

import { urduExplanations } from "./urdu-explanations";
import { withoutOptions } from "./answer-format";
import type { Line } from "../voice/natural-speech";
import type { NarrationCallbacks } from "../voice/use-narrator";

/**
 * Plays one adaptive tutor turn (docs/adaptive-tutor.md) beat by beat: say a line, write that
 * beat's board items while it is being said, cue the character (write / point / celebrate ...),
 * then stop and wait for the student.
 *
 * With sound on, a beat's writing starts when its sound really starts and the next beat starts
 * when it ends; with sound off, beats are paced by their length. Everything the classroom shows
 * (subtitles, board, character) comes from this one `playback`, so they stay together. Students
 * can pause, resume, go back, move on or skip at any time.
 */

/** Gestures the 3D rig understands (kept for the 3D renderer). */
export type AvatarGesture = "idle" | "write" | "point" | "nod";

type BoardEvent = Extract<TutorEvent, { action_id: string }>;
type SpeakEvent = Extract<TutorEvent, { type: "speak" }>;
export type Beat = { language?: "ur-PK"; speak: SpeakEvent | null; board: BoardEvent[] };

export type Playback = {
  messageId: string;
  bilingual: boolean;
  language?: "ur-PK";
  beat: number;
  beats: number;
  /** Action IDs revealed so far; null once the whole turn is shown. */
  revealed: string[] | null;
  gesture: AvatarGesture;
  /** Raw lesson cue from the event (wave, explain, write, point, think, celebrate, ...). */
  cue: string;
  tone: string;
  /** Sound (or silent reading time) is running. */
  talking: boolean;
  /** Waiting for the voice to start this beat. */
  preparing: boolean;
  paused: boolean;
  /** Subtitle cues of the current beat (sentences, long ones split; see `captionsOf`) and the one
   * being said. Kept after the turn ends. */
  sentences: string[];
  sentence: number;
};

type Speak = (id: string, line: Line, callbacks: NarrationCallbacks) => boolean;

const READ_MS_PER_WORD = 300;
const MIN_BEAT_MS = 1300;
const BEAT_GAP_MS = 200;
/** The board starts writing when the voice starts, or after this long if the voice is late. */
export const WRITE_GRACE_MS = 1200;

export function beatsOf(message: ChatMessage, bilingual = false): Beat[] {
  const beats: Beat[] = [];
  const ask = message.tutor?.events.find((e) => e.type === "ask_question");
  const choices = ask?.type === "ask_question" ? (ask.question.choices ?? []) : [];
  for (const e of message.tutor?.events ?? []) {
    if (!("beat" in e) || typeof e.beat !== "number") continue;
    while (beats.length <= e.beat) beats.push({ speak: null, board: [] });
    if (e.type === "speak") beats[e.beat].speak = { ...e, text: withoutOptions(e.text, choices) };
    else if ("action_id" in e) beats[e.beat].board.push(e as BoardEvent);
  }
  const ordered = beats.filter((b) => b.speak || b.board.length > 0);
  const turn = message.tutor;
  const urdu = bilingual && turn?.unit_id && turn.lesson_states?.includes("EXPLAIN")
    ? urduExplanations[turn.unit_id] : undefined;
  if (urdu) {
    // The question is the last spoken beat. Insert a concept explanation without changing board or answer events.
    const index = ask ? Math.max(0, ordered.length - 1) : ordered.length;
    const model = ordered.find((beat) => beat.speak)?.speak;
    if (model) ordered.splice(index, 0, {
      language: "ur-PK", board: [],
      speak: { ...model, text: urdu, speech_text: urdu, tone: "neutral", gesture: "explain", pause_after_ms: 0 },
    });
  }
  return ordered;
}

/** Sentences for subtitles. Never splits inside `$...$`. */
export function sentencesOf(text: string): string[] {
  const out: string[] = [];
  let current = "";
  let math = false;
  const clean = text.replace(/\s+/g, " ").trim();
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    current += ch;
    if (ch === "$") math = !math;
    const next = clean[i + 1];
    if (!math && /[.!?]/.test(ch) && next === " " && /[A-Z0-9"'“$(]/.test(clean[i + 2] ?? "")) {
      out.push(current.trim());
      current = "";
    }
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

/** At most about two lines of subtitle text. */
export const CAPTION_CHARS = 96;

/**
 * Subtitle cues: the sentences of a beat, with any sentence longer than two lines split at a
 * comma, semicolon or dash (else between words) into pieces of at most `max` characters. Never
 * splits inside `$...$`. Each cue is shown on its own, in step with the voice.
 */
export function captionsOf(text: string, max = CAPTION_CHARS): string[] {
  const out: string[] = [];
  for (const sentence of sentencesOf(text)) {
    let rest = sentence;
    while (rest.length > max) {
      const cut = cutAt(rest, max);
      if (cut <= 0) break;
      out.push(rest.slice(0, cut).trim());
      rest = rest.slice(cut).trim();
    }
    if (rest) out.push(rest);
  }
  return out;
}

function cutAt(text: string, max: number): number {
  let math = false;
  let clause = -1;
  let space = -1;
  for (let i = 0; i < Math.min(text.length, max); i++) {
    const ch = text[i];
    if (ch === "$") math = !math;
    if (math || text[i + 1] !== " ") continue;
    if (/[,;:\u2014]/.test(ch) && i > max * 0.4) clause = i + 1;
    space = i + 1;
  }
  return clause > 0 ? clause : space;
}

/** Which sentence is being said when `share` (0-1) of the beat has been said. */
export function sentenceAt(sentences: readonly string[], share: number): number {
  const total = sentences.reduce((n, s) => n + s.length, 0);
  let end = 0;
  for (let i = 0; i < sentences.length; i++) {
    end += sentences[i].length;
    if (share * total < end) return i;
  }
  return Math.max(0, sentences.length - 1);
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

export function estimateMs(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(MIN_BEAT_MS, words * READ_MS_PER_WORD);
}

const shownBefore = (beats: Beat[], beat: number) =>
  beats.slice(0, beat).flatMap((b) => b.board.map((e) => e.action_id));

type Current = { message: ChatMessage; beats: Beat[]; beat: number; shown: string[] };

export function useTurnPlayer({
  speak,
  stopSpeech,
  prefetch,
  voiceOn,
  bilingual = false,
}: {
  speak: Speak;
  stopSpeech: () => void;
  prefetch?: (lines: Line[]) => void;
  voiceOn: boolean;
  bilingual?: boolean;
}) {
  const [playback, setPlayback] = useState<Playback | null>(null);
  const run = useRef(0);
  const timers = useRef<number[]>([]);
  const current = useRef<Current | null>(null);
  const share = useRef(0);
  const nextBeatRef = useRef<(() => void) | null>(null);
  const voiceOnRef = useRef(voiceOn);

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
    nextBeatRef.current = null;
    setPlayback((p) =>
      p && p.messageId === messageId
        ? { ...p, revealed: null, gesture: "idle", cue: "idle", talking: false, preparing: false, paused: false }
        : p,
    );
  }, []);

  const runFrom = useCallback(
    (message: ChatMessage, beats: Beat[], startBeat: number, shown: string[]) => {
      run.current += 1;
      const token = run.current;
      const id = message.message_id;
      const personality = message.tutor?.personality ?? "supportive_friend";
      clearTimers();
      const line = (b: Beat): Line | null =>
        b.speak ? { text: b.speak.speech_text, language: b.language, personality, tone: b.speak.tone ?? "neutral" } : null;

      const step = (i: number) => {
        if (token !== run.current) return;
        clearTimers();
        if (i >= beats.length) {
          finish(id);
          return;
        }
        current.current = { message, beats, beat: i, shown };
        share.current = 0;
        const beat = beats[i];
        const spoken = line(beat);
        const sentences = captionsOf(beat.speak?.text ?? "");
        const est = estimateMs(spoken?.text ?? "");
        const cue = cueOf(beat.speak);
        const withVoice = voiceOnRef.current && spoken !== null;
        setPlayback({
          messageId: id,
          bilingual: beats.some((item) => item.language === "ur-PK"),
          language: beat.language,
          beat: i,
          beats: beats.length,
          revealed: [...shown],
          gesture: gestureFor(cue),
          cue,
          tone: beat.speak?.tone ?? "neutral",
          talking: false,
          preparing: withVoice,
          paused: false,
          sentences,
          sentence: 0,
        });

        const at = (value: number) => {
          share.current = Math.max(share.current, value);
          const index = sentenceAt(sentences, value);
          setPlayback((p) => (p && p.messageId === id && p.beat === i && p.sentence < index ? { ...p, sentence: index } : p));
        };

        // Once the line is really being said: write this beat's board items while it is said.
        let begun = false;
        const begin = () => {
          if (begun || token !== run.current) return;
          begun = true;
          setPlayback((p) => (p && p.messageId === id ? { ...p, talking: true, preparing: false } : p));
          const gap = Math.min(1600, est / (beat.board.length + 1));
          beat.board.forEach((e, j) => {
            later(250 + j * gap, () => {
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
        };

        let advanced = false;
        const next = () => {
          if (advanced || token !== run.current) return;
          advanced = true;
          clearTimers();
          for (const e of beat.board) if (!shown.includes(e.action_id)) shown.push(e.action_id);
          setPlayback((p) => (p && p.messageId === id ? { ...p, revealed: [...shown] } : p));
          later(BEAT_GAP_MS + (beat.speak?.pause_after_ms ?? 0), () => step(i + 1));
        };
        nextBeatRef.current = next;

        const said =
          withVoice &&
          spoken !== null &&
          speak(`${id}#${i}`, spoken, { onStart: begin, onProgress: at, onDone: next });
        if (said) {
          prefetch?.(beats.slice(i + 1, i + 2).flatMap((b) => line(b) ?? []));
          // The board never waits long for the voice, and an engine that never reports its end
          // can't stall the lesson.
          later(WRITE_GRACE_MS, begin);
          later(est * 3 + 30000, next);
        } else {
          begin();
          const steps = Math.max(1, sentences.length * 2);
          for (let k = 1; k < steps; k++) later((est * k) / steps, () => at(k / steps));
          later(est, next);
        }
      };
      step(startBeat);
    },
    [finish, prefetch, speak],
  );

  const play = useCallback(
    (message: ChatMessage, fromBeat = 0) => {
      const beats = beatsOf(message, bilingual);
      stopSpeech();
      if (beats.length === 0) {
        run.current += 1;
        clearTimers();
        current.current = null;
        setPlayback(null);
        return;
      }
      const start = Math.max(0, Math.min(fromBeat, beats.length - 1));
      runFrom(message, beats, start, shownBefore(beats, start));
    },
    [bilingual, runFrom, stopSpeech],
  );

  /** Pause mid-turn ("Wait"): stop talking and writing, keep the place. */
  const pause = useCallback(() => {
    if (!current.current) return;
    run.current += 1;
    clearTimers();
    stopSpeech();
    setPlayback((p) =>
      p ? { ...p, talking: false, preparing: false, paused: true, gesture: "idle", cue: "listen" } : p,
    );
  }, [stopSpeech]);

  /** Resume from the start of the beat that was interrupted. */
  const resume = useCallback(() => {
    const c = current.current;
    if (c) runFrom(c.message, c.beats, c.beat, c.shown);
  }, [runFrom]);

  /** Move to another beat of this turn: the board shows exactly what that beat starts from. */
  const goTo = useCallback(
    (beat: number) => {
      const c = current.current;
      if (!c) return;
      stopSpeech();
      if (beat >= c.beats.length) {
        run.current += 1;
        finish(c.message.message_id);
        return;
      }
      const start = Math.max(0, beat);
      runFrom(c.message, c.beats, start, shownBefore(c.beats, start));
    },
    [finish, runFrom, stopSpeech],
  );
  const nextBeat = useCallback(() => current.current && goTo(current.current.beat + 1), [goTo]);
  /** Replay this beat, or the one before when this one has only just started. */
  const previousBeat = useCallback(() => {
    const c = current.current;
    if (c) goTo(share.current > 0.25 || c.beat === 0 ? c.beat : c.beat - 1);
  }, [goTo]);

  const skip = useCallback(() => {
    const id = current.current?.message.message_id;
    run.current += 1;
    stopSpeech();
    clearTimers();
    current.current = null;
    nextBeatRef.current = null;
    setPlayback((p) =>
      p && (!id || p.messageId === id)
        ? {
            ...p,
            revealed: null,
            gesture: "idle",
            cue: "idle",
            talking: false,
            preparing: false,
            paused: false,
          }
        : p,
    );
  }, [stopSpeech]);

  // Muting mid-beat keeps the place: the rest of the beat is paced silently. Unmuting speaks from
  // the next beat on, so nothing is said twice.
  const muted = useEffectEvent(() => {
    const c = current.current;
    if (!c || !playback || playback.paused) return;
    stopSpeech();
    const rest = estimateMs(c.beats[c.beat].speak?.speech_text ?? "") * (1 - share.current);
    setPlayback((p) => (p ? { ...p, talking: true, preparing: false } : p));
    later(Math.max(600, rest), () => nextBeatRef.current?.());
  });
  useEffect(() => {
    const was = voiceOnRef.current;
    voiceOnRef.current = voiceOn;
    if (was && !voiceOn) muted();
  }, [voiceOn]);

  useEffect(
    () => () => {
      run.current += 1;
      clearTimers();
    },
    [],
  );

  const playing = playback !== null && playback.revealed !== null;
  return {
    playback,
    playing,
    play,
    skip,
    pause,
    resume,
    nextBeat,
    previousBeat,
    paused: playing && (playback?.paused ?? false),
  };
}
