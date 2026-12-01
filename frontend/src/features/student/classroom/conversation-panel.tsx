"use client";

import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";

import { api, unwrap } from "@/lib/api/client";
import type { ChatMessage, LessonContext } from "@/lib/api/types";

import { useLessonSession, type InputMode } from "../lib/use-lesson-session";
import { MathText } from "../ui/math";
import { ErrorNotice } from "../ui/states";
import { characterState, type CharacterState } from "../character/character-state";
import { CharacterPicker, TutorAvatar } from "./tutor-avatar";
import { VoicePreview } from "../voice/voice-preview";
import { useTurnPlayer } from "./turn-player";
import { latestTurn, TutorReplies, VerdictLine } from "./tutor-turn";
import { useReadAloudPreference } from "../voice/read-aloud-preference";
import { spokenTextFor } from "../voice/spoken-text";
import { useSpeechRecognition } from "../voice/use-speech-recognition";
import { useSpeechSynthesis } from "../voice/use-speech-synthesis";
import { SpeakerIcon, VoiceControls, VoiceStatus } from "../voice/voice-controls";

/** Tutor personalities (GET /instructor/tutor/catalog has descriptions and sample lines). */
const TUTOR_STYLES = [
  ["supportive_friend", "Supportive friend"],
  ["playful_savage", "Playful savage"],
  ["juicy_gossip", "Juicy gossip"],
  ["professional_teacher", "Professional teacher"],
  ["exam_focused", "Exam coach"],
] as const;

export type AvatarState = {
  state: CharacterState;
  talking: boolean;
  status: string;
  playing: boolean;
  onSkip: () => void;
};

/** Pause before a spoken question is sent, so the student can stop or edit it. */
export const AUTO_SEND_MS = 3000;

export type LessonSessionApi = ReturnType<typeof useLessonSession>;

/** Standalone panel that owns its own lesson session. */
export function ConversationPanel({
  studentId,
  context,
  lessonTitle,
}: {
  studentId: string;
  context: LessonContext;
  lessonTitle: string | null;
}) {
  const session = useLessonSession(studentId, context);
  return <ConversationView session={session} lessonTitle={lessonTitle} />;
}

/**
 * AI instructor conversation: session start, history, the composer, and voice (P03).
 * Typed and spoken questions go through the same P02 endpoint; spoken ones are sent with
 * `input_mode: "voice"`. Replies can be read aloud from their `speech_text`.
 * The session is passed in, so the lesson room can share it with the whiteboard (P04).
 */
export function ConversationView({
  session,
  lessonTitle,
  onShowBoard,
  onBoardReveal,
  layout = "panel",
  onAvatar,
}: {
  session: LessonSessionApi;
  lessonTitle: string | null;
  /** Offered on replies with board steps (e.g. to switch to the Board tab on phones). */
  onShowBoard?: () => void;
  /** Adaptive tutor playback: which board actions of `messageId` are written so far (null = all). */
  onBoardReveal?: (messageId: string | null, revealed: string[] | null) => void;
  /** panel: a chat column (default). stage: the tutor on top of the lesson, latest turn large,
   * earlier messages folded away under "Conversation so far". */
  layout?: "panel" | "stage";
  /** When given, the avatar is drawn elsewhere (at the whiteboard) from this live state. */
  onAvatar?: (avatar: AvatarState | null) => void;
}) {
  const { state, messages, pendingText, sending, sendError, start, send, reset } = session;
  const [draft, setDraft] = useState("");
  const [draftMode, setDraftMode] = useState<InputMode>("text");
  const [autoSending, setAutoSending] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const active = state.status === "active";
  const showConversation = messages.length > 0 || pendingText !== null;

  const synthesis = useSpeechSynthesis();
  const [autoSpeak, setAutoSpeak] = useReadAloudPreference();
  const recognition = useSpeechRecognition({
    onTranscript: (text) => {
      const existing = draft.trim();
      setDraftMode("voice");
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
  const awaiting = turn?.events.find((e) => e.type === "await_input");

  // Adaptive tutor: play each new turn beat by beat (speech, board writing, avatar gestures).
  const player = useTurnPlayer({
    speak: synthesis.speak,
    stopSpeech: synthesis.stop,
    voiceOn: autoSpeak && synthesis.supported,
  });
  const playedRef = useRef<string | null>(null);
  const latestInstructor = [...messages].reverse().find((m) => m.role === "instructor") ?? null;
  const playLatest = useEffectEvent((message: ChatMessage) => player.play(message));
  useEffect(() => {
    if (!latestInstructor?.tutor || session.lastUpdate !== "reply") return;
    if (playedRef.current === latestInstructor.message_id) return;
    playedRef.current = latestInstructor.message_id;
    playLatest(latestInstructor);
  }, [latestInstructor, session.lastUpdate]);
  const playback = player.playback;
  const [style, setStyle] = useState<string | null>(null);
  const avatarVisible = active && Boolean(turn);
  const avatarTalking = player.playing && (playback?.talking ?? false);
  const avatarCharacter: CharacterState = characterState({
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
  const reportReveal = useEffectEvent((id: string | null, revealed: string[] | null) =>
    onBoardReveal?.(id, revealed),
  );
  useEffect(() => {
    reportReveal(playback?.messageId ?? null, playback?.revealed ?? null);
  }, [playback?.messageId, playback?.revealed]);
  const avatarStatus = player.paused
    ? "Paused. Press Continue when you're ready."
    : player.playing
    ? playback?.gesture === "write"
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
  const reportAvatar = useEffectEvent(() =>
    onAvatar?.(
      avatarVisible
        ? {
            state: avatarCharacter,
            talking: avatarTalking,
            status: avatarStatus,
            playing: player.playing,
            onSkip: player.skip,
          }
        : null,
    ),
  );
  useEffect(() => {
    reportAvatar();
  }, [avatarVisible, avatarTalking, avatarCharacter, avatarStatus, player.playing]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" }); // only the chat scrolls
  }, [messages.length, sending]);

  async function submitText(text: string, mode: InputMode) {
    const trimmed = text.trim();
    setAutoSending(false);
    if (!trimmed || !active || sending) return;
    synthesis.stop(); // never talk over a new question
    const reply = await send(trimmed, mode);
    if (!reply) return; // keep the draft so it can be resent
    setDraft("");
    setDraftMode("text");
    // Adaptive turns are played by the turn player (see the effect above).
    if (autoSpeak && !reply.tutor) synthesis.speak(reply.message_id, spokenTextFor(reply));
  }

  const sendSpokenDraft = useEffectEvent(() => {
    void submitText(draft, draftMode);
  });

  // Countdown for a spoken question: send after AUTO_SEND_MS unless edited or cancelled.
  useEffect(() => {
    if (!autoSending) return;
    const id = window.setTimeout(() => sendSpokenDraft(), AUTO_SEND_MS);
    return () => window.clearTimeout(id);
  }, [autoSending]);

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void submitText(draft, draftMode);
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submitText(draft, draftMode);
    }
  }

  function onMicPress() {
    if (recognition.status === "listening") {
      recognition.stop();
      return;
    }
    synthesis.stop(); // no playback while the microphone is open (avoids feedback)
    synthesis.clearError();
    setAutoSending(false);
    recognition.start();
  }

  function onSpeakMessage(message: ChatMessage) {
    if (message.tutor) {
      // Replay the whole turn: speech, board writing and gestures.
      if (player.playing && playback?.messageId === message.message_id) player.skip();
      else {
        recognition.cancel();
        player.play(message);
      }
      return;
    }
    if (synthesis.speakingId === message.message_id) {
      synthesis.stop();
      return;
    }
    recognition.cancel();
    synthesis.speak(message.message_id, spokenTextFor(message));
  }

  function onReset() {
    player.skip();
    recognition.cancel();
    synthesis.stop();
    setAutoSending(false);
    setDraft("");
    setDraftMode("text");
    reset();
  }

  const startArea = (
          <div className="flex h-full flex-col items-center justify-center text-center">
            {state.status === "restoring" ? (
              <p role="status" className="text-sm text-muted">
                Reopening your lesson…
              </p>
            ) : state.status === "failed" ? (
              <div className="w-full max-w-sm text-left">
                <ErrorNotice error={state.error} onRetry={start} />
                <p className="mt-3 text-xs text-muted">
                  The lesson content on the board comes from the curriculum and works without the
                  tutor.
                </p>
              </div>
            ) : active ? (
              <p className="max-w-xs text-sm text-muted">
                Your session has started. Type or speak a question about{" "}
                {lessonTitle ?? "this lesson"}.
              </p>
            ) : (
              <div className="max-w-xs text-left">
                <p className="font-display text-lg font-semibold">Ready when you are</p>
                <p className="mt-2 text-sm leading-relaxed text-muted">
                  We&apos;ll take it one idea at a time: I explain, we work through an example
                  together, then you try one. Ask for a hint or a different explanation whenever
                  you like.
                </p>
                <button
                  type="button"
                  onClick={start}
                  disabled={state.status === "starting"}
                  className="mt-5 inline-flex items-center gap-2 rounded-lg bg-accent px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60 dark:text-[#151412]"
                >
                  {state.status === "starting" ? "Starting…" : "Start lesson"}
                </button>
              </div>
            )}
          </div>
  );

  const composer = (
      <form onSubmit={onSubmit} className="space-y-2 border-t border-border p-3">
        {sendError && <ErrorNotice error={sendError} compact />}
        {active && turn && (
          <TutorReplies
            turn={turn}
            disabled={sending || listening}
            onReply={(text) => void submitText(text, "text")}
          />
        )}
        <label htmlFor="student-message" className="sr-only">
          Message the AI instructor
        </label>
        <textarea
          id="student-message"
          rows={2}
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            setAutoSending(false); // editing means the student wants to review first
            if (e.target.value.trim() === "") setDraftMode("text");
          }}
          onKeyDown={onKeyDown}
          maxLength={4000}
          disabled={!active || listening}
          placeholder={
            listening
              ? "Listening…"
              : active
                ? (awaiting?.type === "await_input" && awaiting.placeholder) ||
                  "Type your answer or a question… (Enter to send)"
                : "Start the lesson to ask questions"
          }
          className="block w-full resize-none rounded-lg border border-border bg-surface px-3 py-2 text-[15px] outline-none placeholder:text-muted focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/20 disabled:cursor-not-allowed disabled:opacity-60"
        />
        <div className="flex flex-wrap items-center gap-2">
          <VoiceControls
            recognitionSupported={recognition.supported}
            recognitionStatus={recognition.status}
            micDisabled={!active || sending}
            onMicPress={onMicPress}
            synthesisSupported={synthesis.supported}
            autoSpeak={autoSpeak}
            onAutoSpeakChange={(on) => {
              setAutoSpeak(on);
              if (!on) synthesis.stop();
            }}
          />
          <button
            type="submit"
            disabled={!active || sending || listening || draft.trim() === ""}
            className="ml-auto rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-40 dark:text-[#151412]"
          >
            Send
          </button>
        </div>
        <VoiceStatus
          recognitionSupported={recognition.supported}
          recognitionStatus={recognition.status}
          interim={recognition.interim}
          recognitionError={recognition.error}
          onCancelListening={recognition.cancel}
          onDismissRecognitionError={recognition.clearError}
          autoSending={autoSending}
          onSendNow={() => void submitText(draft, draftMode)}
          onCancelAutoSend={() => setAutoSending(false)}
          speaking={synthesis.speakingId !== null}
          onStopSpeaking={synthesis.stop}
          synthesisError={synthesis.error}
          onDismissSynthesisError={synthesis.clearError}
        />
      </form>
  );

  if (layout === "stage") {
    const latest = latestInstructor;
    const earlier = messages.filter((m) => m !== latest);
    const playingLatest = latest !== null && player.playing && playback?.messageId === latest.message_id;
    // While a turn plays, show only the lines said so far; afterwards the whole reply.
    const spoken =
      playingLatest && latest?.tutor
        ? latest.tutor.events
            .filter((e) => e.type === "speak" && e.beat <= (playback?.beat ?? 0))
            .map((e) => (e.type === "speak" ? e.text : ""))
        : null;
    const boardSteps = latest?.whiteboard_actions?.length ?? 0;
    return (
      <section aria-labelledby="instructor-title" className="rounded-xl border border-border bg-surface">
        <header className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-b border-border px-5 py-2.5">
          <h2 id="instructor-title" className="shrink-0 text-base font-semibold">
            Your tutor
          </h2>
          <div className="flex flex-wrap items-center justify-end gap-2">
            {onAvatar && active && latest?.tutor && <CharacterPicker />}
            {active && latest?.tutor && (
              <VoicePreview personality={style ?? latest.tutor.personality} onBeforePlay={player.pause} />
            )}
            {active && latest?.tutor && state.status === "active" && (
              <label className="flex items-center gap-1.5 text-xs text-muted">
                Style
                <select
                  className="rounded border border-border bg-surface px-1.5 py-0.5 text-xs text-foreground"
                  value={style ?? latest.tutor.personality}
                  onChange={(e) => {
                    const personality = e.target.value as NonNullable<ChatMessage["tutor"]>["personality"];
                    setStyle(personality);
                    const bold = personality === "playful_savage" || personality === "juicy_gossip";
                    void unwrap(
                      api.PATCH("/api/v1/instructor/sessions/{session_id}/tutor", {
                        params: { path: { session_id: state.session.session_id } },
                        body: {
                          student_id: state.session.student_id,
                          personality,
                          intensity: bold ? 3 : 2,
                        },
                      }),
                    ).catch(() => setStyle(null));
                  }}
                >
                  {TUTOR_STYLES.map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {active && (
              <button
                type="button"
                onClick={onReset}
                disabled={sending}
                title="Start a new conversation for this lesson"
                className="rounded-md px-2 py-1 text-xs font-medium text-muted hover:bg-border/50 hover:text-foreground disabled:opacity-40"
              >
                Start over
              </button>
            )}
            <SessionBadge status={state.status} />
          </div>
        </header>

        {!showConversation ? (
          <div className="px-5 py-8">{startArea}</div>
        ) : (
          <div className="flex gap-4 px-5 pt-3 pb-1">
            {latest?.tutor && !onAvatar && (
              <TutorAvatar
                layout="figure"
                talking={avatarTalking}
                state={avatarCharacter}
                status={avatarStatus}
                playing={player.playing}
                onSkip={player.skip}
              />
            )}
            <div className="min-w-0 flex-1" aria-live="polite">
              {latest ? (
                <>
                  {latest.tutor && <VerdictLine turn={latest.tutor} />}
                  <div className="max-h-44 space-y-1 overflow-y-auto pr-2 text-base leading-relaxed [&_p]:my-1">
                    {spoken ? (
                      spoken.map((line, i) => <MathText key={i} text={line} />)
                    ) : (
                      <MathText text={latest.text} />
                    )}
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-muted">
                    <span>{avatarStatus}</span>
                    {(synthesis.supported || latest.tutor) && (
                      <button
                        type="button"
                        onClick={() => onSpeakMessage(latest)}
                        aria-label={playingLatest ? "Stop reading this reply" : "Read this reply aloud"}
                        className="inline-flex items-center gap-1 font-medium hover:text-foreground"
                      >
                        <SpeakerIcon off={playingLatest} />
                        {playingLatest ? "Stop" : latest.tutor ? "Replay" : "Listen"}
                      </button>
                    )}
                    {playingLatest && !player.paused && (
                      <button type="button" onClick={player.pause} className="font-medium hover:text-foreground">
                        Wait
                      </button>
                    )}
                    {player.paused && (
                      <button type="button" onClick={player.resume} className="font-medium text-accent hover:underline">
                        Continue
                      </button>
                    )}
                    {playingLatest && (
                      <button type="button" onClick={player.skip} className="font-medium hover:text-foreground">
                        Skip to the end
                      </button>
                    )}
                    {boardSteps > 0 &&
                      (onShowBoard ? (
                        <button type="button" onClick={onShowBoard} className="font-medium hover:text-foreground">
                          {boardSteps} step{boardSteps === 1 ? "" : "s"} on the board
                        </button>
                      ) : (
                        <span>
                          {boardSteps} step{boardSteps === 1 ? "" : "s"} on the board
                        </span>
                      ))}
                  </div>
                </>
              ) : (
                <p className="text-sm text-muted">
                  Your session has started. Type or speak a question about {lessonTitle ?? "this lesson"}.
                </p>
              )}
              {pendingText !== null && (
                <p className="mt-3 text-[15px] text-muted">
                  You: <MathText text={pendingText} />
                </p>
              )}
              {sending && <p className="mt-1 text-sm italic text-muted">Tutor is writing…</p>}
            </div>
          </div>
        )}

        {composer}

        {earlier.length > 0 && (
          <details className="group border-t border-border">
            <summary className="cursor-pointer list-none px-5 py-2.5 text-sm text-muted hover:text-foreground">
              <span aria-hidden className="mr-1.5 inline-block transition-transform group-open:rotate-90">›</span>
              Conversation so far ({earlier.length} messages)
            </summary>
            <ol className="max-h-80 space-y-4 overflow-y-auto px-5 pb-4">
              {earlier.map((m) => (
                <MessageBubble
                  key={m.message_id}
                  message={m}
                  canSpeak={synthesis.supported || Boolean(m.tutor)}
                  speaking={
                    m.tutor
                      ? player.playing && playback?.messageId === m.message_id
                      : synthesis.speakingId === m.message_id
                  }
                  onSpeak={() => onSpeakMessage(m)}
                  onShowBoard={onShowBoard}
                />
              ))}
            </ol>
          </details>
        )}
      </section>
    );
  }

  return (
    <section
      aria-labelledby="instructor-title"
      className="flex h-[36rem] flex-col overflow-hidden rounded-xl border border-border bg-surface lg:h-[calc(100dvh-12rem)] lg:min-h-[32rem]"
    >
      <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className="min-w-0">
            <h2 id="instructor-title" className="font-display text-base font-semibold">
              Your tutor
            </h2>
            <p className="truncate text-xs text-muted">{lessonTitle ?? "Choose a lesson"}</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {active && (
            <button
              type="button"
              onClick={onReset}
              disabled={sending}
              title="Start a new conversation for this lesson"
              className="rounded-md px-2 py-1 text-xs font-medium text-muted hover:bg-border/50 hover:text-foreground disabled:opacity-40"
            >
              Start over
            </button>
          )}
          <SessionBadge status={state.status} />
        </div>
      </header>
      {active && turn && (
        <TutorAvatar
          talking={avatarTalking}
          state={avatarCharacter}
          status={avatarStatus}
          playing={player.playing}
          onSkip={player.skip}
        />
      )}

      <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-4">
        {!showConversation ? (
          startArea
        ) : (
          <ol className="space-y-4" aria-live="polite">
            {messages.map((m) => (
              <MessageBubble
                key={m.message_id}
                message={m}
                canSpeak={synthesis.supported || Boolean(m.tutor)}
                speaking={
                  m.tutor
                    ? player.playing && playback?.messageId === m.message_id
                    : synthesis.speakingId === m.message_id
                }
                onSpeak={() => onSpeakMessage(m)}
                onShowBoard={onShowBoard}
              />
            ))}
            {pendingText !== null && (
              <li className="flex justify-end">
                <div className="max-w-[85%] rounded-lg bg-[var(--background)] px-3.5 py-2 text-[15px] leading-relaxed text-muted ring-1 ring-border">
                  <MathText text={pendingText} />
                </div>
              </li>
            )}
            {sending && (
              <li className="flex items-center gap-1.5 px-1 text-xs text-muted">
                <span className="italic">Tutor is writing…</span>
                <span className="sr-only">Instructor is replying</span>
              </li>
            )}
          </ol>
        )}
      </div>

      {composer}
    </section>
  );
}

function SessionBadge({ status }: { status: string }) {
  const styles: Record<string, [string, string]> = {
    idle: ["Not started", "bg-border/70 text-muted"],
    restoring: ["Reopening…", "bg-brand-100 text-brand-800 dark:bg-brand-950 dark:text-brand-200"],
    starting: ["Connecting…", "bg-brand-100 text-brand-800 dark:bg-brand-950 dark:text-brand-200"],
    active: ["Live", "text-emerald-700 dark:text-emerald-300"],
    failed: ["Unavailable", "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200"],
  };
  const [label, cls] = styles[status] ?? styles.idle;
  return (
    <span className={`shrink-0 rounded px-2 py-0.5 text-xs font-medium ${cls}`}>{label}</span>
  );
}

function MessageBubble({
  message,
  canSpeak,
  speaking,
  onSpeak,
  onShowBoard,
}: {
  message: ChatMessage;
  canSpeak: boolean;
  speaking: boolean;
  onSpeak: () => void;
  onShowBoard?: () => void;
}) {
  const mine = message.role === "student";
  return (
    <li className={`pop-in flex ${mine ? "justify-end" : "justify-start"}`}>
      <div
        className={
          mine
            ? "max-w-[85%] rounded-lg bg-[var(--background)] px-3.5 py-2 text-[15px] leading-relaxed ring-1 ring-border"
            : `w-full border-l-2 pl-3.5 text-[15px] leading-relaxed ${
                speaking ? "border-accent" : "border-border"
              }`
        }
      >
        {mine && message.input_mode === "voice" && (
          <span className="mb-0.5 block text-[11px] text-muted">Spoken</span>
        )}
        {!mine && message.tutor && <VerdictLine turn={message.tutor} />}
        <MathText text={message.text} />
        {!mine && (
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted">
            {canSpeak && (
              <button
                type="button"
                onClick={onSpeak}
                aria-label={speaking ? "Stop reading this reply" : "Read this reply aloud"}
                className={`inline-flex items-center gap-1 font-medium hover:text-brand-700 dark:hover:text-brand-300 ${
                  speaking ? "text-brand-700 dark:text-brand-300" : ""
                }`}
              >
                <SpeakerIcon off={speaking} />
                {speaking ? "Stop" : "Listen"}
              </button>
            )}
            {(message.whiteboard_actions?.length ?? 0) > 0 &&
              (onShowBoard ? (
                <button
                  type="button"
                  onClick={onShowBoard}
                  className="inline-flex items-center gap-1 font-medium hover:text-brand-700 dark:hover:text-brand-300"
                >
                  <span aria-hidden>▦</span> {message.whiteboard_actions!.length} step
                  {message.whiteboard_actions!.length === 1 ? "" : "s"} on the board
                </button>
              ) : (
                <span>
                  {message.whiteboard_actions!.length} step
                  {message.whiteboard_actions!.length === 1 ? "" : "s"} on the board
                </span>
              ))}
          </div>
        )}
      </div>
    </li>
  );
}
