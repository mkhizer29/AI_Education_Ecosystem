"use client";

import { useState } from "react";

import type { PaperMarking, QuestionMarking } from "@/lib/api/types";

/** The attempt's score (E06), with a button to mark it. */
export function MarkingSummary({
  marking,
  pending,
  error,
  onMark,
}: {
  marking: PaperMarking | null;
  pending: boolean;
  error: string | null;
  onMark: () => void;
}) {
  return (
    <div className="mt-3 rounded-xl border border-border bg-[var(--surface)] p-3" aria-label="Marking">
      {marking ? (
        <>
          <p className="text-sm font-bold">
            Score: {marking.total_awarded} / {marking.total_marked}
            {marking.total_marked !== marking.max_marks && (
              <span className="font-normal text-muted"> (of {marking.max_marks} on the paper)</span>
            )}
          </p>
          {marking.needs_review_count > 0 && (
            <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">
              {marking.needs_review_count === 1
                ? "1 question needs a teacher to confirm its mark."
                : `${marking.needs_review_count} questions need a teacher to confirm their marks.`}
            </p>
          )}
        </>
      ) : (
        <p className="text-xs text-muted">Mark your attempt step by step and see a worked solution.</p>
      )}
      <button
        type="button"
        onClick={onMark}
        disabled={pending}
        className="mt-2 rounded-full border border-border px-3 py-1 text-xs font-semibold hover:border-brand-400 disabled:opacity-50"
      >
        {pending ? "Marking…" : marking ? "Mark again" : "Mark my attempt"}
      </button>
      {error && (
        <p role="alert" className="mt-1 text-xs text-rose-600">
          {error}
        </p>
      )}
    </div>
  );
}

const STATUS_LABEL: Record<QuestionMarking["status"], string> = {
  marked: "Marked",
  needs_review: "Needs a teacher",
  blank: "Not answered",
  unsupported: "Marked by a teacher",
};

/** One question's marks, step by step, and the worked solution (E06). */
export function QuestionMarkingCard({ result }: { result: QuestionMarking }) {
  const [showWorked, setShowWorked] = useState(false);
  const score =
    result.awarded != null
      ? `${result.awarded} / ${result.max_marks}`
      : result.provisional != null
        ? `${result.provisional} / ${result.max_marks} (provisional)`
        : `– / ${result.max_marks}`;
  return (
    <section aria-label={`Marking for question ${result.question_number}`} className="mt-3 rounded-xl border border-border p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-bold">{score}</p>
        <span className="rounded-full bg-[var(--surface)] px-2 py-0.5 text-[11px] font-bold ring-1 ring-border">
          {STATUS_LABEL[result.status]}
        </span>
      </div>
      {result.review_reason && <p className="mt-1 text-xs text-amber-700 dark:text-amber-300">{result.review_reason}</p>}
      {(result.points ?? []).length > 0 && (
        <ul className="mt-2 space-y-1 text-xs">
          {(result.points ?? []).map((point, i) => (
            <li key={`${point.code}-${i}`} className="flex gap-2">
              <span className={`font-bold ${point.awarded ? "text-emerald-600" : "text-muted line-through"}`}>
                {point.code}
              </span>
              <span>
                {point.description}
                {point.awarded && point.step_index != null && (
                  <span className="text-muted"> · line {point.step_index + 1}</span>
                )}
                {point.note && <span className="block text-muted">{point.note}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
      {(result.steps ?? []).length > 0 && (
        <ol className="mt-2 space-y-1 text-xs">
          {(result.steps ?? []).map((step) => (
            <li key={step.index} className="flex flex-wrap items-center gap-2">
              <span aria-hidden>{step.verdict === "correct" ? "✓" : step.verdict === "incorrect" ? "✗" : "?"}</span>
              <code>{step.text}</code>
              {(step.earned ?? []).map((code, i) => (
                <span key={`${code}-${i}`} className="rounded bg-emerald-50 px-1 font-bold text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-200">
                  {code}
                </span>
              ))}
            </li>
          ))}
        </ol>
      )}
      {(result.worked_solution ?? []).length > 0 && (
        <div className="mt-2">
          <button
            type="button"
            onClick={() => setShowWorked((v) => !v)}
            aria-expanded={showWorked}
            className="text-xs font-semibold text-brand-600 underline-offset-2 hover:underline"
          >
            {showWorked ? "Hide worked solution" : "Show worked solution"}
          </button>
          {showWorked && (
            <ol className="mt-1 list-decimal space-y-1 pl-5 text-xs">
              {(result.worked_solution ?? []).map((step, i) => (
                <li key={i}>
                  <code>{step.expression}</code>
                  <span className="block text-muted">{step.explanation}</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      )}
    </section>
  );
}
