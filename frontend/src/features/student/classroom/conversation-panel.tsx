"use client";

import { useEffect, useRef, type FormEvent, type KeyboardEvent } from "react";

import type { ChatMessage, LessonContext } from "@/lib/api/types";

import { useLessonSession } from "../lib/use-lesson-session";
import { MathText } from "../ui/math";
import { ErrorNotice } from "../ui/states";
import { SpeakerIcon, VoiceControls, VoiceStatus } from "../voice/voice-controls";
import { TutorAvatar } from "./tutor-avatar";
import { TutorReplies, VerdictLine } from "./tutor-turn";
import { useClassroom } from "./use-classroom";

export { AUTO_SEND_MS } from "./use-classroom";

/**
 * The lesson as a chat column: session start, history, composer and voice (P03), on the same
 * `useClassroom` as the full classroom. Typed and spoken messages use the same P02 endpoint;
 * spoken ones are sent with `input_mode: "voice"`.
 */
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
  const classroom = useClassroom(session);
  const { state, messages, pendingText, sending, sendError } = session;
  const { active, turn, narrator, recognition, listening, player, playback } = classroom;
  const scrollRef = useRef<HTMLDivElement>(null);
  const showConversation = messages.length > 0 || pendingText !== null;
  const awaiting = turn?.events.find((e) => e.type === "await_input");

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" }); // only the chat scrolls
  }, [messages.length, sending]);

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void classroom.submitText(classroom.draft, classroom.draftMode);
  }
  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void classroom.submitText(classroom.draft, classroom.draftMode);
    }
  }

  return (
    <section
      aria-labelledby="instructor-title"
      className="flex h-[36rem] flex-col overflow-hidden rounded-xl border border-border bg-surface lg:h-[calc(100dvh-12rem)] lg:min-h-[32rem]"
    >
      <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div className="min-w-0">
          <h2 id="instructor-title" className="font-display text-base font-semibold">
            Your tutor
          </h2>
          <p className="truncate text-xs text-muted">{lessonTitle ?? "Choose a lesson"}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {active && (
            <button
              type="button"
              onClick={classroom.startOver}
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
        <TutorAvatar talking={classroom.talking} state={classroom.character} status={classroom.status} />
      )}

      <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-4">
        {!showConversation ? (
          <div className="flex h-full flex-col items-center justify-center text-center">
            {state.status === "restoring" ? (
              <p role="status" className="text-sm text-muted">
                Reopening your lesson…
              </p>
            ) : state.status === "failed" ? (
              <div className="w-full max-w-sm text-left">
                <ErrorNotice error={state.error} onRetry={() => void session.start()} />
              </div>
            ) : active ? (
              <p className="max-w-xs text-sm text-muted">
                Your session has started. Type or speak a question about {lessonTitle ?? "this lesson"}.
              </p>
            ) : (
              <button
                type="button"
                onClick={() => void session.start()}
                disabled={state.status === "starting"}
                className="inline-flex items-center gap-2 rounded-lg bg-accent px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60 dark:text-[#151412]"
              >
                {state.status === "starting" ? "Starting…" : "Start lesson"}
              </button>
            )}
          </div>
        ) : (
          <ol className="space-y-4" aria-live="polite">
            {messages.map((m) => (
              <MessageBubble
                key={m.message_id}
                message={m}
                canSpeak={narrator.supported || Boolean(m.tutor)}
                speaking={
                  m.tutor
                    ? player.playing && playback?.messageId === m.message_id
                    : narrator.speakingId === m.message_id
                }
                onSpeak={() => classroom.toggleMessage(m)}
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

      <form onSubmit={onSubmit} className="space-y-2 border-t border-border p-3">
        {sendError && <ErrorNotice error={sendError} compact />}
        {active && turn && !player.playing && (
          <TutorReplies
            turn={turn}
            disabled={sending || listening}
            onReply={(text) => void classroom.submitText(text)}
          />
        )}
        <label htmlFor="student-message" className="sr-only">
          Message the AI instructor
        </label>
        <textarea
          id="student-message"
          rows={2}
          value={classroom.draft}
          onChange={(e) => classroom.setDraft(e.target.value)}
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
            onMicPress={() => classroom.pressMic("chat")}
            synthesisSupported={narrator.supported}
            autoSpeak={classroom.autoSpeak}
            onAutoSpeakChange={classroom.setAutoSpeak}
          />
          <button
            type="submit"
            disabled={!active || sending || listening || classroom.draft.trim() === ""}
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
          autoSending={classroom.autoSending}
          onSendNow={classroom.sendSpokenNow}
          onCancelAutoSend={classroom.cancelAutoSend}
          speaking={narrator.speakingId !== null}
          onStopSpeaking={narrator.stop}
          synthesisError={narrator.error}
          onDismissSynthesisError={narrator.clearError}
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
