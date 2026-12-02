"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";

import type { ChatMessage, TutorPreferences, TutorQuestion } from "@/lib/api/types";

import { characterState, type CharacterState } from "../character/character-state";
import type { InputMode, useLessonSession } from "../lib/use-lesson-session";
import { useReadAloudPreference } from "../voice/read-aloud-preference";
import { spokenTextFor } from "../voice/spoken-text";
import { useVoiceSettings } from "../voice/voice-settings";
import { useNarrator } from "../voice/use-narrator";
import { useSpeechRecognition } from "../voice/use-speech-recognition";
import { useTurnPlayer } from "./turn-player";
import { latestTurn } from "./tutor-turn";

export type LessonSessionApi = ReturnType<typeof useLessonSession>;

/** Pause before a spoken message is sent, so the student can stop or edit it. */
export const AUTO_SEND_MS = 3000;

/** Where a spoken transcript goes: the question on the board, or the ask box. */
type MicTarget = "answer" | "chat";

/** The question the tutor is waiting on, wherever it was asked (a pause turn doesn't repeat it). */
export function pendingQuestion(session: LessonSessionApi): TutorQuestion | null {
  const turn = latestTurn(session.messages);
  const id = turn?.awaiting_question_id;
  if (!id) return null;
  for (let i = session.messages.length - 1; i >= 0; i -= 1) {
    for (const e of session.messages[i].tutor?.events ?? []) {
      if (e.type === "ask_question" && e.question.question_id === id) return e.question;
    }
  }
  const stored = session.state.status === "active" ? session.state.session.tutor?.pending_question : null;
  return stored?.question_id === id ? stored : null;
}

/**
 * Everything the classroom does with one lesson session: playing the tutor's turns, the student's
 * microphone and typing, answering the question on the board. One instance per classroom; the
 * board, subtitles, transcript and controls are all views of it.
 */
export function useClassroom(
  session: LessonSessionApi,
  {
    reviewSpoken = false,
  }: {
    /** Spoken questions land in the ask box for the student to review and send themselves. */
    reviewSpoken?: boolean;
  } = {},
) {
  const { state, messages, sending, send, reset } = session;
  const active = state.status === "active";
  const [draft, setDraft] = useState("");
  const [draftMode, setDraftMode] = useState<InputMode>("text");
  const [autoSending, setAutoSending] = useState(false);
  const [micTarget, setMicTarget] = useState<MicTarget>("chat");
  const [spokenAnswer, setSpokenAnswer] = useState("");

  const narrator = useNarrator();
  const { bilingual } = useVoiceSettings();
  const [autoSpeak, setAutoSpeak] = useReadAloudPreference();
  const recognition = useSpeechRecognition({
    onTranscript: (text) => {
      if (micTarget === "answer") {
        setSpokenAnswer(text);
        setAutoSending(true);
        return;
      }
      const existing = draft.trim();
      setDraftMode("voice");
      if (reviewSpoken) {
        setDraft(existing ? `${existing} ${text}` : text);
        return;
      }
      if (existing) {
        // Keep what the student had typed; let them review the combined text themselves.
        setDraft(`${existing} ${text}`);
      } else {
        setDraft(text);
        setAutoSending(true);
      }
    },
  });
  const listening = recognition.status === "listening" || recognition.status === "processing";
  const turn = latestTurn(messages);
  const question = pendingQuestion(session);

  const player = useTurnPlayer({
    bilingual,
    speak: narrator.speak,
    stopSpeech: narrator.stop,
    prefetch: narrator.prefetch,
    voiceOn: autoSpeak && narrator.supported,
  });
  const playback = player.playback;

  // Play each new tutor turn once (a restored lesson is shown, not replayed).
  const playedRef = useRef<string | null>(null);
  const latest = [...messages].reverse().find((m) => m.role === "instructor") ?? null;
  const playLatest = useEffectEvent((message: ChatMessage) => player.play(message));
  useEffect(() => {
    if (!latest?.tutor || session.lastUpdate !== "reply") return;
    if (playedRef.current === latest.message_id) return;
    playedRef.current = latest.message_id;
    playLatest(latest);
  }, [latest, session.lastUpdate]);

  const character: CharacterState = characterState({
    playing: player.playing,
    paused: player.paused,
    talking: playback?.talking ?? false,
    cue: playback?.cue ?? "idle",
    micOpen: listening,
    sending,
    verdict: turn?.assessment?.verdict ?? null,
    move: turn?.move ?? null,
    lessonState: turn?.lesson_state ?? null,
  });
  const status = player.paused
    ? "Paused. Press Continue when you're ready."
    : player.playing
      ? playback?.preparing
        ? "Taking a breath…"
        : playback?.gesture === "write"
          ? "Writing on the board…"
          : playback?.gesture === "point"
            ? "Showing you on the board…"
            : "Explaining…"
      : listening
        ? "Listening…"
        : sending
          ? "Reading your answer…"
          : turn?.awaiting_question_id
            ? "Your turn. I'm waiting for your answer."
            : turn?.phase === "completed"
              ? "Lesson complete. Ask me anything."
              : "Tell me when you're ready.";

  async function submit(text: string, mode: InputMode, questionId: string | null): Promise<boolean> {
    const trimmed = text.trim();
    setAutoSending(false);
    if (!trimmed || !active || sending) return false;
    narrator.stop(); // never talk over the student
    if (player.playing) player.skip();
    const reply = await send(trimmed, mode, questionId);
    if (!reply) return false; // keep what was typed so it can be resent
    setDraft("");
    setDraftMode("text");
    setSpokenAnswer("");
    // Adaptive turns are played by the effect above.
    if (autoSpeak && !reply.tutor) {
      narrator.speak(reply.message_id, {
        text: spokenTextFor(reply),
        personality: "supportive_friend",
        tone: "neutral",
      });
    }
    return true;
  }

  /** A chat message: a question, a request ("slow down"), or an answer typed in the ask box. */
  const submitText = (text: string, mode: InputMode = "text") => submit(text, mode, null);
  /** An answer from the question's own widget. Marked once, by the engine, for this question. */
  const submitAnswer = (text: string, mode: InputMode = "text") =>
    submit(text, mode, question?.question_id ?? null);

  const sendSpoken = useEffectEvent(() => {
    if (micTarget === "answer") void submitAnswer(spokenAnswer, "voice");
    else void submitText(draft, draftMode);
  });
  useEffect(() => {
    if (!autoSending) return;
    const id = window.setTimeout(() => sendSpoken(), AUTO_SEND_MS);
    return () => window.clearTimeout(id);
  }, [autoSending]);

  function sendSpokenNow() {
    if (micTarget === "answer") void submitAnswer(spokenAnswer, "voice");
    else void submitText(draft, draftMode);
  }

  function pressMic(target: MicTarget = "chat") {
    if (recognition.status === "listening") {
      recognition.stop();
      return;
    }
    if (player.playing) player.pause(); // interrupting the tutor keeps its place
    narrator.stop(); // no playback while the microphone is open (avoids feedback)
    narrator.clearError();
    setAutoSending(false);
    setSpokenAnswer("");
    setMicTarget(target);
    recognition.start();
  }

  /** Hear a message again: whole tutor turns replay with their board and gestures. */
  function toggleMessage(message: ChatMessage, fromBeat = 0) {
    if (message.tutor) {
      if (player.playing && playback?.messageId === message.message_id && fromBeat === 0) player.skip();
      else {
        recognition.cancel();
        player.play(message, fromBeat);
      }
      return;
    }
    if (narrator.speakingId === message.message_id) {
      narrator.stop();
      return;
    }
    recognition.cancel();
    narrator.speak(message.message_id, {
      text: spokenTextFor(message),
      personality: "supportive_friend",
      tone: "neutral",
    });
  }

  function startOver() {
    player.skip();
    recognition.cancel();
    narrator.stop();
    setAutoSending(false);
    setDraft("");
    setDraftMode("text");
    setSpokenAnswer("");
    reset();
  }

  return {
    session,
    active,
    turn,
    latest,
    bilingual,
    question,
    player,
    playback,
    narrator,
    recognition,
    listening,
    character,
    status,
    avatarVisible: active && Boolean(turn),
    talking: player.playing && (playback?.talking ?? false),
    autoSpeak,
    setAutoSpeak: (on: boolean) => {
      setAutoSpeak(on);
      if (!on && !player.playing) narrator.stop();
    },
    draft,
    setDraft: (text: string) => {
      setDraft(text);
      setAutoSending(false); // editing means the student wants to review first
      if (text.trim() === "") setDraftMode("text");
    },
    draftMode,
    autoSending,
    cancelAutoSend: () => setAutoSending(false),
    sendSpokenNow,
    micTarget,
    spokenAnswer,
    submitText,
    submitAnswer,
    pressMic,
    toggleMessage,
    startOver,
  };
}

export type Classroom = ReturnType<typeof useClassroom>;
export type Preferences = TutorPreferences;
