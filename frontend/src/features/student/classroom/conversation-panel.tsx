"use client";

import {
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent,
} from "react";

import type { ChatMessage, LessonContext } from "@/lib/api/types";

import { useLessonSession, type InputMode } from "../lib/use-lesson-session";
import { TutorAvatar } from "./tutor-avatar";
import { MathText } from "../ui/math";
import { ErrorNotice } from "../ui/states";
import { Sticker } from "../ui/stickers";
import { useReadAloudPreference } from "../voice/read-aloud-preference";
import { spokenTextFor } from "../voice/spoken-text";
import { useSpeechRecognition } from "../voice/use-speech-recognition";
import { useSpeechSynthesis } from "../voice/use-speech-synthesis";
import { SpeakerIcon, VoiceControls, VoiceStatus } from "../voice/voice-controls";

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
}: {
  session: LessonSessionApi;
  lessonTitle: string | null;
  /** Offered on replies with board steps (e.g. to switch to the Board tab on phones). */
  onShowBoard?: () => void;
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
    if (autoSpeak) synthesis.speak(reply.message_id, spokenTextFor(reply));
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
    if (synthesis.speakingId === message.message_id) {
      synthesis.stop();
      return;
    }
    recognition.cancel();
    synthesis.speak(message.message_id, spokenTextFor(message));
  }

  function onReset() {
    recognition.cancel();
    synthesis.stop();
    setAutoSending(false);
    setDraft("");
    setDraftMode("text");
    reset();
  }

  return (
    <section
      aria-labelledby="instructor-title"
      className="flex h-[36rem] flex-col overflow-hidden rounded-3xl border border-border bg-surface paper lg:h-[calc(100dvh-9rem)] lg:min-h-[32rem]"
    >
      <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <span
            aria-hidden
            className="grid size-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-brand-500 to-sun-400 text-sm font-semibold text-white"
          >
            AI
          </span>
          <div className="min-w-0">
            <h2 id="instructor-title" className="text-sm font-bold">
              AI instructor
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
      <TutorAvatar speaking={synthesis.speakingId !== null} />

      <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-4">
        {!showConversation ? (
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
                  AI instructor.
                </p>
              </div>
            ) : active ? (
              <p className="max-w-xs text-sm text-muted">
                Your session has started. Type or speak a question about{" "}
                {lessonTitle ?? "this lesson"}.
              </p>
            ) : (
              <div className="max-w-xs">
                <Sticker kind="chat" size={64} tilt={-6} className="mb-3" />
                <p className="text-sm font-medium">Learn with your AI instructor</p>
                <p className="mt-1 text-sm text-muted">
                  Start a session to get explanations and ask follow-up questions about this
                  lesson.
                </p>
                <button
                  type="button"
                  onClick={start}
                  disabled={state.status === "starting"}
                  className="mt-4 inline-flex items-center gap-2 rounded-xl bg-brand-gradient shadow-glow px-4 py-2.5 text-sm font-semibold text-white transition hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 disabled:opacity-60"
                >
                  {state.status === "starting" ? "Starting…" : "Start lesson"}
                </button>
              </div>
            )}
          </div>
        ) : (
          <ol className="space-y-3" aria-live="polite">
            {messages.map((m) => (
              <MessageBubble
                key={m.message_id}
                message={m}
                canSpeak={synthesis.supported}
                speaking={synthesis.speakingId === m.message_id}
                onSpeak={() => onSpeakMessage(m)}
                onShowBoard={onShowBoard}
              />
            ))}
            {pendingText !== null && (
              <li className="flex justify-end">
                <div className="max-w-[88%] rounded-2xl rounded-br-md bg-brand-600/80 px-3.5 py-2.5 text-sm leading-relaxed text-white dark:bg-brand-500/80">
                  <MathText text={pendingText} />
                </div>
              </li>
            )}
            {sending && (
              <li className="flex items-center gap-1.5 px-1 text-xs text-muted">
                <span className="size-1.5 animate-bounce rounded-full bg-brand-400" />
                <span className="size-1.5 animate-bounce rounded-full bg-brand-400 [animation-delay:120ms]" />
                <span className="size-1.5 animate-bounce rounded-full bg-brand-400 [animation-delay:240ms]" />
                <span className="sr-only">Instructor is replying</span>
              </li>
            )}
          </ol>
        )}
      </div>

      <form onSubmit={onSubmit} className="space-y-2 border-t border-border bg-background/50 p-3">
        {sendError && <ErrorNotice error={sendError} compact />}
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
                ? "Ask a question… (Enter to send)"
                : "Start the lesson to ask questions"
          }
          className="block w-full resize-none rounded-xl border border-border bg-surface px-3 py-2 text-sm outline-none placeholder:text-muted focus-visible:border-brand-500 focus-visible:ring-2 focus-visible:ring-brand-500/30 disabled:cursor-not-allowed disabled:opacity-60"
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
            className="ml-auto rounded-xl bg-brand-gradient shadow-glow px-4 py-2 text-sm font-semibold text-white transition hover:brightness-110 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 disabled:cursor-not-allowed disabled:opacity-40"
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
    </section>
  );
}

function SessionBadge({ status }: { status: string }) {
  const styles: Record<string, [string, string]> = {
    idle: ["Not started", "bg-border/70 text-muted"],
    restoring: ["Reopening…", "bg-brand-100 text-brand-800 dark:bg-brand-950 dark:text-brand-200"],
    starting: ["Connecting…", "bg-brand-100 text-brand-800 dark:bg-brand-950 dark:text-brand-200"],
    active: ["Live", "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"],
    failed: ["Unavailable", "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200"],
  };
  const [label, cls] = styles[status] ?? styles.idle;
  return (
    <span className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium ${cls}`}>{label}</span>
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
        className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${
          mine
            ? "rounded-br-md bg-brand-gradient text-white"
            : `rounded-bl-md border bg-background ${
                speaking ? "border-brand-400 ring-2 ring-brand-400/30" : "border-border"
              }`
        }`}
      >
        {mine && message.input_mode === "voice" && (
          <span className="mb-0.5 block text-[10px] font-medium uppercase tracking-wide text-white/75">
            Spoken
          </span>
        )}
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
