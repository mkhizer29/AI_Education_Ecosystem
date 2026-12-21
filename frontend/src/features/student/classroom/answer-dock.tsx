"use client";

import { ErrorNotice } from "../ui/states";
import { RECOGNITION_ERROR_TEXT } from "../voice/voice-controls";
import { widgetFor } from "./answer-format";
import { AnswerWidget, QuestionPrompt } from "./answer-widgets";
import { VerdictLine } from "./tutor-turn";
import type { Classroom } from "./use-classroom";

/**
 * The student's turn: the question the tutor is waiting on, the right way to answer it, and help
 * (hint, explain differently, skip). Appears when the tutor finishes presenting (or is skipped),
 * so it never interrupts the explanation. `panel`: the right half of a split screen beside the
 * board, with large options; `dock`: a strip at the bottom of the board.
 */
export function AnswerDock({ classroom, layout = "dock" }: { classroom: Classroom; layout?: "dock" | "panel" }) {
  const { question, player, session, recognition, turn } = classroom;
  const sending = session.sending;
  if (!classroom.active || player.playing) return null;
  if (!question) return sending ? null : <Wrap layout={layout}><QuickReplies classroom={classroom} /></Wrap>;

  const hearing = classroom.micTarget === "answer" && classroom.listening;
  const spoken = classroom.micTarget === "answer" && classroom.autoSending ? classroom.spokenAnswer : null;
  const micProblem = classroom.micTarget === "answer" ? recognition.error : null;
  const retry = (question.attempt ?? 1) > 1;

  const picture = ["label_diagram", "graph_point"].includes(widgetFor(question));
  const large = layout === "panel";
  return (
    <Wrap tall={picture} layout={layout}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <p className="text-xs font-semibold text-brand-700 dark:text-brand-300">
          {sending ? "Checking…" : retry ? "Try again" : "Your turn"}
        </p>
        {turn?.assessment?.verdict && !sending && (
          <div className="flex items-baseline gap-1.5 [&_p]:mb-0">
            <span className="text-xs text-muted">Last answer:</span>
            <VerdictLine turn={turn} />
          </div>
        )}
      </div>
      <QuestionPrompt question={question} large={large} />
      <AnswerWidget
        large={large}
        // A new attempt starts with an empty widget.
        key={`${question.question_id}:${question.attempt}:${session.messages.length}`}
        question={question}
        disabled={sending || hearing}
        onSubmit={(text) => void classroom.submitAnswer(text)}
      />

      {session.sendError && (
        <div className="flex flex-wrap items-center gap-3">
          <div className="min-w-0 flex-1">
            <ErrorNotice error={session.sendError} compact />
          </div>
          <span className="text-xs text-muted">Your answer wasn&apos;t sent. Try again when you&apos;re ready.</span>
        </div>
      )}
      {hearing && (
        <p role="status" className="text-sm text-red-700 dark:text-red-300">
          Listening… {recognition.interim && <em>“{recognition.interim}”</em>}{" "}
          <button type="button" onClick={recognition.cancel} className="font-medium underline">
            Cancel
          </button>
        </p>
      )}
      {spoken && (
        <p role="status" className="flex flex-wrap items-center gap-3 text-sm">
          <span>
            Sending your spoken answer: <em>“{spoken}”</em>
          </span>
          <button type="button" onClick={classroom.sendSpokenNow} className="font-medium text-accent hover:underline">
            Send now
          </button>
          <button type="button" onClick={classroom.cancelAutoSend} className="font-medium hover:underline">
            Cancel
          </button>
        </p>
      )}
      {micProblem && (
        <p role="alert" className="text-[13px] text-amber-800 dark:text-amber-200">
          {RECOGNITION_ERROR_TEXT[micProblem]}
        </p>
      )}
      <QuickReplies classroom={classroom} />
    </Wrap>
  );
}

function Wrap({ children, tall = false, layout = "dock" }: { children: React.ReactNode; tall?: boolean; layout?: "dock" | "panel" }) {
  return (
    <section
      aria-label="Your answer"
      data-layout={layout}
      className={
        layout === "panel"
          ? "board-surface relative z-10 h-full min-h-0 space-y-4 overflow-y-auto px-5 py-5 sm:px-6"
          : `board-surface relative z-10 min-h-0 space-y-3 overflow-y-auto border-t-2 border-dashed border-brand-200 px-4 py-3 sm:px-6 dark:border-brand-900 ${
              tall ? "max-h-[72%]" : "max-h-[58%]"
            }`
      }
    >
      {children}
    </section>
  );
}

/** Help on this question. Shown only while waiting for an answer. */
const QUESTION_HELP = ["Give me a hint", "I don't know", "Explain it differently", "Show me a picture", "Another example", "Skip"];

function QuickReplies({ classroom }: { classroom: Classroom }) {
  const { question, turn, session, recognition } = classroom;
  const wait = turn?.events.find((e) => e.type === "await_input");
  const replies = question ? QUESTION_HELP : wait?.type === "await_input" ? (wait.suggestions ?? []) : [];
  const hearing = classroom.micTarget === "answer" && classroom.listening;
  if (replies.length === 0 && !question) return null;
  return (
    <div
      className="flex items-center gap-1.5 max-sm:-mx-1 max-sm:overflow-x-auto max-sm:px-1 max-sm:pb-1 sm:flex-wrap [&>button]:shrink-0"
      aria-label="Quick replies"
      role="group"
    >
      {question && (
        <button
          type="button"
          aria-pressed={hearing}
          disabled={!recognition.supported || session.sending || recognition.status === "processing"}
          title={recognition.supported ? "Say your answer" : "Voice input isn't supported in this browser"}
          onClick={() => classroom.pressMic("answer")}
          className={`rounded-md border px-2.5 py-1 text-[13px] font-medium disabled:opacity-40 ${
            hearing ? "border-red-400 text-red-700 dark:text-red-300" : "border-border bg-surface hover:border-accent"
          }`}
        >
          {hearing ? "Stop listening" : "Answer by voice"}
        </button>
      )}
      {replies.map((r) => (
        <button
          key={r}
          type="button"
          disabled={session.sending || classroom.listening}
          onClick={() => void classroom.submitText(r)}
          className="rounded-md border border-border bg-surface px-2.5 py-1 text-[13px] text-muted hover:border-accent hover:text-foreground disabled:opacity-40"
        >
          {r}
        </button>
      ))}
    </div>
  );
}
