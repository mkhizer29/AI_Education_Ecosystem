"use client";

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";

import type { ChatMessage, LessonContext } from "@/lib/api/types";

import { useLessonSession } from "../lib/use-lesson-session";
import { MathText } from "../ui/math";
import { ComingIn, ErrorNotice } from "../ui/states";

/**
 * AI instructor conversation: session start, message history and the student composer.
 * Talks to the real `/instructor/*` endpoints (P02). Voice controls are placeholders for P03.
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
  const { state, messages, pendingText, sending, sendError, start, send, reset } =
    useLessonSession(studentId, context);
  const [draft, setDraft] = useState("");
  const scrollRef = useRef<HTMLDivElement>(null);
  const active = state.status === "active";
  const showConversation = messages.length > 0 || pendingText !== null;

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" }); // only the chat scrolls
  }, [messages.length, sending]);

  async function submit(e?: FormEvent) {
    e?.preventDefault();
    const text = draft.trim();
    if (!text || !active || sending) return;
    if (await send(text)) setDraft("");
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void submit();
    }
  }

  return (
    <section
      aria-labelledby="instructor-title"
      className="flex h-[36rem] flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-sm lg:h-[calc(100dvh-9rem)] lg:min-h-[32rem]"
    >
      <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <span
            aria-hidden
            className="grid size-9 shrink-0 place-items-center rounded-full bg-gradient-to-br from-violet-500 to-orange-400 text-sm font-semibold text-white"
          >
            AI
          </span>
          <div className="min-w-0">
            <h2 id="instructor-title" className="text-sm font-semibold">
              AI instructor
            </h2>
            <p className="truncate text-xs text-muted">{lessonTitle ?? "Choose a lesson"}</p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {active && (
            <button
              type="button"
              onClick={reset}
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
                Your session has started. Ask anything about {lessonTitle ?? "this lesson"}.
              </p>
            ) : (
              <div className="max-w-xs">
                <p className="text-sm font-medium">Learn with your AI instructor</p>
                <p className="mt-1 text-sm text-muted">
                  Start a session to get explanations and ask follow-up questions about this
                  lesson.
                </p>
                <button
                  type="button"
                  onClick={start}
                  disabled={state.status === "starting"}
                  className="mt-4 inline-flex items-center gap-2 rounded-xl bg-violet-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-violet-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-500 disabled:opacity-60 dark:bg-violet-500 dark:hover:bg-violet-400"
                >
                  {state.status === "starting" ? "Starting…" : "Start lesson"}
                </button>
              </div>
            )}
          </div>
        ) : (
          <ol className="space-y-3" aria-live="polite">
            {messages.map((m) => (
              <MessageBubble key={m.message_id} message={m} />
            ))}
            {pendingText !== null && (
              <li className="flex justify-end">
                <div className="max-w-[88%] rounded-2xl rounded-br-md bg-violet-600/80 px-3.5 py-2.5 text-sm leading-relaxed text-white dark:bg-violet-500/80">
                  <MathText text={pendingText} />
                </div>
              </li>
            )}
            {sending && (
              <li className="flex items-center gap-1.5 px-1 text-xs text-muted">
                <span className="size-1.5 animate-bounce rounded-full bg-violet-400" />
                <span className="size-1.5 animate-bounce rounded-full bg-violet-400 [animation-delay:120ms]" />
                <span className="size-1.5 animate-bounce rounded-full bg-violet-400 [animation-delay:240ms]" />
                <span className="sr-only">Instructor is replying</span>
              </li>
            )}
          </ol>
        )}
      </div>

      <form onSubmit={submit} className="space-y-2 border-t border-border bg-background/50 p-3">
        {sendError && <ErrorNotice error={sendError} compact />}
        <label htmlFor="student-message" className="sr-only">
          Message the AI instructor
        </label>
        <textarea
          id="student-message"
          rows={2}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
          maxLength={4000}
          disabled={!active}
          placeholder={active ? "Ask a question… (Enter to send)" : "Start the lesson to ask questions"}
          className="block w-full resize-none rounded-xl border border-border bg-surface px-3 py-2 text-sm outline-none placeholder:text-muted focus-visible:border-violet-500 focus-visible:ring-2 focus-visible:ring-violet-500/30 disabled:cursor-not-allowed disabled:opacity-60"
        />
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled
            aria-label="Hold to talk (coming in P03)"
            title="Push-to-talk — coming in P03"
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-border px-3 py-2 text-xs font-medium text-muted disabled:cursor-not-allowed disabled:opacity-70"
          >
            <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden>
              <rect x="9" y="3" width="6" height="11" rx="3" />
              <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
            </svg>
            Hold to talk
          </button>
          <button
            type="button"
            disabled
            aria-label="Read replies aloud (coming in P03)"
            title="Spoken replies — coming in P03"
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-xl border border-border px-3 py-2 text-xs font-medium text-muted disabled:cursor-not-allowed disabled:opacity-70"
          >
            <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <path d="M4 10v4h4l5 4V6L8 10H4zM16 9a4 4 0 0 1 0 6" />
            </svg>
            Read aloud
          </button>
          <button
            type="submit"
            disabled={!active || sending || draft.trim() === ""}
            className="ml-auto rounded-xl bg-violet-600 px-4 py-2 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-violet-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-500 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-violet-500 dark:hover:bg-violet-400"
          >
            Send
          </button>
        </div>
        <p className="flex items-center gap-1.5 text-[11px] text-muted">
          <ComingIn issue="P03" /> Push-to-talk and spoken replies
        </p>
      </form>
    </section>
  );
}

function SessionBadge({ status }: { status: string }) {
  const styles: Record<string, [string, string]> = {
    idle: ["Not started", "bg-border/70 text-muted"],
    restoring: ["Reopening…", "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-200"],
    starting: ["Connecting…", "bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-200"],
    active: ["Live", "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"],
    failed: ["Unavailable", "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200"],
  };
  const [label, cls] = styles[status] ?? styles.idle;
  return (
    <span className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-medium ${cls}`}>{label}</span>
  );
}

function MessageBubble({ message }: { message: ChatMessage }) {
  const mine = message.role === "student";
  return (
    <li className={`flex ${mine ? "justify-end" : "justify-start"}`}>
      <div
        className={`max-w-[88%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${
          mine
            ? "rounded-br-md bg-violet-600 text-white dark:bg-violet-500"
            : "rounded-bl-md border border-border bg-background"
        }`}
      >
        <MathText text={message.text} />
        {!mine && (message.whiteboard_actions?.length ?? 0) > 0 && (
          <p className="mt-1.5 text-[11px] text-muted">
            Includes {message.whiteboard_actions!.length} board step(s) — shown on the board in P04.
          </p>
        )}
      </div>
    </li>
  );
}
