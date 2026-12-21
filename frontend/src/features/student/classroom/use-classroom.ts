"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";

import type { BoardReference, ChatMessage, TutorPreferences, TutorQuestion } from "@/lib/api/types";

import { characterState, type CharacterState } from "../character/character-state";
import type { InputMode, useLessonSession } from "../lib/use-lesson-session";
import { useReadAloudPreference } from "../voice/read-aloud-preference";
import { spokenTextFor } from "../voice/spoken-text";
import { useVoiceSettings } from "../voice/voice-settings";
import { useNarrator } from "../voice/use-narrator";
import { useSpeechRecognition } from "../voice/use-speech-recognition";
import { isBargeIn, isEcho, localCommand } from "./interruption";
import { useTurnPlayer } from "./turn-player";
import { latestTurn } from "./tutor-turn";

export type LessonSessionApi = ReturnType<typeof useLessonSession>;

/** Pause before a spoken message is sent, so the student can stop or edit it. */
export const AUTO_SEND_MS = 3000;

/** Where a spoken transcript goes: the question on the board, or the ask box. */
type MicTarget = "answer" | "chat";

/** A turn the student cut into: the beat they reached and the board items they had seen. */
type Held = { messageId: string; beat: number; revealed: string[] };

/** Recognition failures that mean the microphone can't be used: fall back to typing. */
const MIC_FAILURES = new Set(["permission-denied", "no-microphone", "network", "unsupported", "failed"]);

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
      if (handsFree && micTarget === "chat") {
        heardHandsFree(text);
        return;
      }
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

  // --- Cutting in (FYP-21) --------------------------------------------------------------------
  // The turn the student cut into, held at the beat they reached: its unseen board items stay
  // hidden and, if the reply says so, the turn carries on from that beat afterwards.
  const [held, setHeld] = useState<Held | null>(null);
  const [resumeAfter, setResumeAfter] = useState<{ replyId: string; beat: number } | null>(null);
  // Hands-free: the microphone stays open, even while the tutor talks, and speaking cuts in.
  const [handsFree, setHandsFreeState] = useState(false);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  // From the student's last words (or Send) to the tutor's first word of the reply.
  const [latency, setLatency] = useState<number | null>(null);
  const sentAt = useRef(0);
  const [timedReply, setTimedReply] = useState<string | null>(null);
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

  /** The tutor turn being presented right now, if the student is cutting into one. */
  function cuttingInto(): Held | null {
    if (!player.playing || !playback) return null;
    const message = messages.find((m) => m.message_id === playback.messageId);
    if (!message?.tutor) return null;
    return { messageId: playback.messageId, beat: playback.beat, revealed: playback.revealed ?? [] };
  }

  async function submit(
    text: string,
    mode: InputMode,
    questionId: string | null,
    boardRef: BoardReference | null = null,
  ): Promise<boolean> {
    const trimmed = text.trim();
    setAutoSending(false);
    if (!trimmed || !active || sending) return false;
    const cut = questionId ? null : cuttingInto();
    if (cut) {
      // "wait", "carry on", "say that again" only steer the playback: no round trip.
      const command = localCommand(trimmed);
      if (command) {
        if (command === "pause") player.pause();
        else if (command === "resume") player.resume();
        else player.previousBeat();
        setDraft("");
        setDraftMode("text");
        return true;
      }
      // Keep the turn the student is in the middle of (or still owed after a side answer).
      setHeld((h) => h ?? cut);
    }
    narrator.stop(); // never talk over the student
    if (player.playing) player.skip();
    sentAt.current = performance.now();
    const reply = await send(trimmed, mode, questionId, cut ? { message_id: cut.messageId, beat: cut.beat } : null, boardRef);
    if (!reply) {
      if (cut) setHeld(null); // not sent: the board shows the whole turn again
      return false; // keep what was typed so it can be resent
    }
    setTimedReply(reply.message_id);
    const resumes = reply.tutor?.resumes;
    if (resumes) setResumeAfter({ replyId: reply.message_id, beat: resumes.beat });
    else {
      setHeld(null); // the lesson moved on: the interrupted turn is stale
      setResumeAfter(null);
    }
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
  /** A question about a board item the student marked or tapped (FYP-25). */
  const askAboutBoard = (text: string, boardRef: BoardReference) => submit(text, "text", null, boardRef);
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

  // After the reply to a cut-in has been played, carry on with the held turn from its beat.
  const carryOn = useEffectEvent(() => {
    if (!resumeAfter || !held) return;
    const original = messages.find((m) => m.message_id === held.messageId);
    setResumeAfter(null);
    setHeld(null);
    if (original?.tutor) player.play(original, resumeAfter.beat);
  });
  const replyDone = resumeAfter !== null && !player.playing && !sending && playback?.messageId === resumeAfter.replyId;
  useEffect(() => {
    if (!replyDone) return;
    const id = window.setTimeout(() => carryOn(), 0);
    return () => window.clearTimeout(id);
  }, [replyDone]);

  // Time from the student's words to the tutor's first word of the reply.
  const firstWord = Boolean(playback?.talking && timedReply && playback.messageId === timedReply);
  useEffect(() => {
    if (!firstWord) return;
    const ms = performance.now() - sentAt.current;
    const id = window.setTimeout(() => {
      setLatency(Math.round(ms));
      setTimedReply(null);
    }, 0);
    return () => window.clearTimeout(id);
  }, [firstWord]);

  // Hands-free: what the microphone heard while it stayed open.
  const currentLine = player.playing ? (playback?.sentences ?? []).join(" ") : "";
  function heardHandsFree(text: string) {
    if (player.playing && !player.paused && isEcho(text, currentLine)) return; // the tutor's own voice
    void submit(text, "voice", null);
  }
  // Cut in as soon as the student is clearly talking (before they finish the sentence).
  const bargeIn = useEffectEvent((interim: string) => {
    if (!handsFree || !player.playing || player.paused) return;
    if (isBargeIn(interim, currentLine)) player.pause();
  });
  useEffect(() => {
    if (recognition.interim) bargeIn(recognition.interim);
  }, [recognition.interim]);
  // Keep listening: the browser ends each recognition after a pause, so start again.
  const keepListening = useEffectEvent(() => {
    if (handsFree && active && recognition.status === "idle") {
      setMicTarget("chat");
      recognition.start();
    }
  });
  useEffect(() => {
    if (!handsFree || recognition.status !== "idle") return;
    const id = window.setTimeout(() => keepListening(), 250);
    return () => window.clearTimeout(id);
  }, [handsFree, recognition.status]);
  // The microphone can't be used: hands-free stops and the student is told to type.
  const micFailed = useEffectEvent((error: string) => {
    if (!handsFree) return;
    if (MIC_FAILURES.has(error)) {
      setHandsFreeState(false);
      setVoiceNotice(
        error === "permission-denied"
          ? "Hands-free stopped: the microphone isn't allowed. You can type instead."
          : error === "network"
            ? "Hands-free stopped: speech recognition lost its connection. You can type instead."
            : error === "no-microphone"
              ? "Hands-free stopped: no microphone is available. You can type instead."
              : "Hands-free stopped: voice input isn't working. You can type instead.",
      );
    }
    recognition.clearError(); // "no-speech" and the like: just listen again
  });
  useEffect(() => {
    const error = recognition.error;
    if (!error) return;
    const id = window.setTimeout(() => micFailed(error), 0);
    return () => window.clearTimeout(id);
  }, [recognition.error]);

  function setHandsFree(on: boolean) {
    setHandsFreeState(on);
    setVoiceNotice(null);
    if (on) {
      narrator.clearError();
      setMicTarget("chat");
      if (recognition.status === "idle") recognition.start(); // from the click: allows the mic
    } else {
      recognition.cancel();
    }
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
    setHeld(null);
    setResumeAfter(null);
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
      // Starting to type while the tutor talks is cutting in: it stops and waits for you.
      if (text.trim() !== "" && player.playing && !player.paused) player.pause();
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
    askAboutBoard,
    pressMic,
    toggleMessage,
    startOver,
    /** The turn the student cut into (its unseen board items stay hidden until it carries on). */
    held,
    handsFree,
    setHandsFree,
    voiceNotice,
    dismissVoiceNotice: () => setVoiceNotice(null),
    /** Milliseconds from the student's words to the tutor's first word of its last reply. */
    latency,
  };
}

export type Classroom = ReturnType<typeof useClassroom>;
export type Preferences = TutorPreferences;
