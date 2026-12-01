"use client";

import type { ChatMessage, TutorTurn } from "@/lib/api/types";

import { MathText } from "../ui/math";

/**
 * Small pieces of the adaptive tutor's turn (docs/adaptive-tutor.md): the verdict on the
 * student's last answer, answer buttons for yes/no questions and the tutor's quick replies.
 */

export function latestTurn(messages: ChatMessage[]): TutorTurn | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const m = messages[i];
    if (m.role === "instructor") return m.tutor ?? null;
  }
  return null;
}

const VERDICT: Record<string, { label: string; cls: string; mark: string }> = {
  correct: { label: "Correct", cls: "text-emerald-700 dark:text-emerald-300", mark: "✓" },
  partially_correct: { label: "Partly right", cls: "text-sun-700 dark:text-sun-300", mark: "½" },
  incorrect: { label: "Not quite", cls: "text-danger", mark: "✗" },
};

/** "✓ Correct" / "✗ Not quite · Sign error with a negative term" above the tutor's reply. */
export function VerdictLine({ turn }: { turn: TutorTurn }) {
  const verdict = turn.assessment?.verdict;
  if (!verdict || !(verdict in VERDICT)) return null;
  const v = VERDICT[verdict];
  const mistake = turn.assessment?.misconception?.label;
  return (
    <p className={`mb-1.5 text-sm font-semibold ${v.cls}`}>
      <span aria-hidden className="mr-1.5">
        {v.mark}
      </span>
      {v.label}
      {mistake && <span className="font-normal text-muted"> · {mistake}</span>}
    </p>
  );
}

/** Yes/no buttons for choice questions, then the quick replies the tutor offers. */
export function TutorReplies({
  turn,
  disabled,
  onReply,
}: {
  turn: TutorTurn;
  disabled: boolean;
  onReply: (text: string) => void;
}) {
  const ask = turn.events.find((e) => e.type === "ask_question");
  const wait = turn.events.find((e) => e.type === "await_input");
  const choices = ask?.type === "ask_question" ? ask.question.choices ?? [] : [];
  const suggestions = wait?.type === "await_input" ? wait.suggestions ?? [] : [];
  if (choices.length === 0 && suggestions.length === 0) return null;
  return (
    <div className="flex flex-wrap items-center gap-1.5" aria-label="Quick replies">
      {choices.map((c) => (
        <button
          key={c}
          type="button"
          disabled={disabled}
          onClick={() => onReply(c)}
          className="rounded-md border border-accent px-3.5 py-1.5 text-sm font-semibold text-accent capitalize hover:bg-accent hover:text-white disabled:opacity-40 dark:hover:text-[#151412]"
        >
          {c}
        </button>
      ))}
      {choices.length > 0 && suggestions.length > 0 && (
        <span aria-hidden className="mx-1 h-5 w-px bg-border" />
      )}
      {suggestions.map((s) => (
        <button
          key={s}
          type="button"
          disabled={disabled}
          onClick={() => onReply(s)}
          className="rounded-md border border-border px-2.5 py-1 text-[13px] text-muted hover:border-accent hover:text-foreground disabled:opacity-40"
        >
          {s}
        </button>
      ))}
    </div>
  );
}

/** The current question as the tutor asked it, for places that want to show it on its own. */
export function QuestionText({ turn }: { turn: TutorTurn }) {
  const ask = turn.events.find((e) => e.type === "ask_question");
  if (ask?.type !== "ask_question") return null;
  return <MathText text={ask.question.prompt} />;
}
