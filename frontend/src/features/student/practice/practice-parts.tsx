"use client";

import { useState, type KeyboardEvent } from "react";

import type { ApiError } from "@/lib/api/client";
import type { AttemptStep, Hint, StepVerdict } from "@/lib/api/types";

import { MathExpr } from "../ui/math";
import { ErrorNotice } from "../ui/states";
import { formatTip, MAX_STEP_LENGTH, plainToLatex } from "./plain-math";

// --- Verdicts -------------------------------------------------------------------------------

const VERDICT: Record<StepVerdict, { label: string; icon: string; tone: string; help?: string }> = {
  correct: {
    label: "Correct",
    icon: "✓",
    tone: "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-100",
  },
  incorrect: {
    label: "Not quite",
    icon: "✗",
    tone: "border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-100",
  },
  uncertain: {
    label: "Can't check this one",
    icon: "?",
    tone: "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-100",
    help: "This isn't marked wrong. Try writing the step more simply, or carry on.",
  },
  unsupported: {
    label: "Format not recognised",
    icon: "i",
    tone: "border-sky-200 bg-sky-50 text-sky-900 dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-sky-100",
    help: "This doesn't mean your maths is wrong — the checker couldn't read it. Rewrite it using the format tips.",
  },
};

export function PlainMath({ expression, className = "" }: { expression: string; className?: string }) {
  const latex = plainToLatex(expression);
  return latex ? (
    <MathExpr latex={latex} className={className} />
  ) : (
    <code className={`font-mono ${className}`}>{expression}</code>
  );
}

/** Steps grouped by position: the latest submission per position, earlier tries kept as history. */
export function groupSteps(steps: readonly AttemptStep[]) {
  const byIndex = new Map<number, AttemptStep[]>();
  for (const s of steps) byIndex.set(s.step_index, [...(byIndex.get(s.step_index) ?? []), s]);
  return [...byIndex.entries()]
    .sort(([a], [b]) => a - b)
    .map(([index, tries]) => ({ index, latest: tries[tries.length - 1], earlier: tries.slice(0, -1) }));
}

export function StepCard({
  index,
  latest,
  earlier,
  readOnly,
  busy,
  onHint,
  onCorrect,
}: {
  index: number;
  latest: AttemptStep;
  earlier: AttemptStep[];
  readOnly: boolean;
  busy: boolean;
  onHint: (stepId: string) => void;
  onCorrect: (index: number) => void;
}) {
  const r = latest.result;
  const v = r ? VERDICT[r.verdict] : null;
  return (
    <li className="pop-in rounded-2xl border border-border bg-surface p-4" data-step-index={index} data-verdict={r?.verdict}>
      <div className="flex items-start gap-3">
        <span className="grid size-7 shrink-0 place-items-center rounded-full bg-teal-100 text-xs font-semibold text-teal-800 dark:bg-teal-900 dark:text-teal-100">
          {index + 1}
        </span>
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-lg">
              <PlainMath expression={latest.expression} />
            </span>
            {r?.is_final_answer && (
              <span className="rounded-full bg-yellow-300 px-2.5 py-0.5 text-xs font-semibold text-teal-950">★ Final answer</span>
            )}
          </div>
          {v && r && (
            <div role="status" className={`rounded-xl border px-3 py-2 text-sm ${v.tone}`}>
              <p className="font-semibold">
                <span aria-hidden className="mr-1.5 inline-grid size-5 place-items-center rounded-full bg-white/70 text-xs dark:bg-black/20">
                  {v.icon}
                </span>
                {v.label}
              </p>
              {r.feedback && <p className="mt-1">{r.feedback}</p>}
              {r.misconception && <p className="mt-1 text-xs opacity-90">Common mistake: {r.misconception.label}</p>}
              {v.help && <p className="mt-1 text-xs opacity-90">{v.help}</p>}
            </div>
          )}
          {!readOnly && r && r.verdict !== "correct" && (
            <div className="flex flex-wrap gap-2">
              {r.verdict === "incorrect" && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onHint(latest.step_id)}
                  className="rounded-lg border border-yellow-300 bg-yellow-50 px-3 py-1.5 text-xs font-semibold text-yellow-900 hover:bg-yellow-100 disabled:opacity-50 dark:border-yellow-700 dark:bg-yellow-500/10 dark:text-yellow-100"
                >
                  Hint for this step
                </button>
              )}
              <button
                type="button"
                onClick={() => onCorrect(index)}
                className="rounded-lg border border-border px-3 py-1.5 text-xs font-semibold hover:bg-border/40"
              >
                {r.verdict === "incorrect" ? "Correct this step" : "Rewrite this step"}
              </button>
            </div>
          )}
          {earlier.length > 0 && (
            <details className="text-xs text-muted">
              <summary className="cursor-pointer">Earlier tries ({earlier.length})</summary>
              <ul className="mt-1 space-y-1">
                {earlier.map((s) => (
                  <li key={s.step_id} className="flex items-center gap-2">
                    <span className="line-through opacity-80">
                      <PlainMath expression={s.expression} />
                    </span>
                    <span>— {s.result ? VERDICT[s.result.verdict].label.toLowerCase() : "not checked"}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      </div>
    </li>
  );
}

// --- Composer -------------------------------------------------------------------------------

export function StepComposer({
  stepIndex,
  retrying,
  onAddNew,
  busy,
  error,
  onSubmit,
}: {
  stepIndex: number;
  retrying: boolean;
  onAddNew: () => void;
  busy: boolean;
  error: ApiError | null;
  /** Resolves true when the step was checked (the draft is then cleared). */
  onSubmit: (expression: string) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState("");
  const tip = formatTip(draft);
  const latex = plainToLatex(draft);
  const canSend = draft.trim() !== "" && draft.length <= MAX_STEP_LENGTH && !busy;

  async function send() {
    if (!canSend) return;
    if (await onSubmit(draft.trim())) setDraft("");
  }
  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  }

  return (
    <div className="space-y-2 rounded-2xl border-2 border-dashed border-teal-300 bg-teal-50/40 p-4 dark:border-teal-800 dark:bg-teal-950/20">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor="step-input" className="text-sm font-semibold">
          {retrying ? `Try step ${stepIndex + 1} again` : `Step ${stepIndex + 1}`}
        </label>
        {retrying && (
          <button type="button" onClick={onAddNew} className="text-xs font-medium text-teal-700 hover:underline dark:text-teal-300">
            Add a new step instead
          </button>
        )}
      </div>
      <div className="flex gap-2">
        <input
          id="step-input"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
          maxLength={MAX_STEP_LENGTH}
          spellCheck={false}
          autoComplete="off"
          placeholder="e.g. 3x = 9"
          aria-describedby="step-help"
          className="min-w-0 flex-1 rounded-xl border border-border bg-surface px-3 py-2 font-mono text-[15px] outline-none focus-visible:border-teal-500 focus-visible:ring-2 focus-visible:ring-teal-500/30"
        />
        <button
          type="button"
          onClick={() => void send()}
          disabled={!canSend}
          className="rounded-xl bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-teal-400 dark:text-teal-950"
        >
          {busy ? "Checking…" : "Check step"}
        </button>
      </div>
      {latex && (
        <p className="text-sm text-muted">
          Preview: <MathExpr latex={latex} />
        </p>
      )}
      {tip && <p className="text-xs text-amber-800 dark:text-amber-200">{tip}</p>}
      {error && <ErrorNotice error={error} compact />}
      <details id="step-help" className="text-xs text-muted">
        <summary className="cursor-pointer font-medium">How to type maths</summary>
        <ul className="mt-1.5 list-disc space-y-0.5 pl-5">
          <li>
            One step per line, as an equation: <code>2x + y = 10</code> or <code>2*x + y = 10</code>
          </li>
          <li>
            Answers: <code>x = 4</code>, or both at once: <code>x = 3, y = 1</code>
          </li>
          <li>
            Use <code>^</code> for powers and brackets as normal: <code>2(x + y) = 8</code>
          </li>
          <li>Only the letters in the question can be checked. Press Enter to check.</li>
        </ul>
      </details>
    </div>
  );
}

// --- Hints ----------------------------------------------------------------------------------

const LEVEL_NAME: Record<number, string> = { 1: "Idea", 2: "Guidance", 3: "Next step" };

export function HintPanel({
  hints,
  stepNumber,
  readOnly,
  busy,
  error,
  onRequest,
}: {
  hints: readonly Hint[];
  stepNumber: (stepId: string) => number | null;
  readOnly: boolean;
  busy: boolean;
  error: ApiError | null;
  onRequest: () => void;
}) {
  const maxed = error?.status === 409 && error.details?.max_hint_level !== undefined;
  return (
    <section aria-labelledby="hints-title" className="rounded-3xl border border-border bg-surface p-5 paper">
      <div className="flex items-center justify-between gap-2">
        <h2 id="hints-title" className="font-semibold">
          Hints
        </h2>
        <span className="text-xs text-muted">{hints.length} used</span>
      </div>
      <p className="mt-1 text-xs text-muted">Hints get a little stronger each time, but never give the whole answer.</p>
      {hints.length > 0 && (
        <ol className="mt-3 space-y-2" aria-live="polite">
          {hints.map((h) => {
            const n = h.step_id ? stepNumber(h.step_id) : null;
            return (
              <li key={h.hint_id} className="pop-in rounded-xl border border-yellow-200 bg-yellow-50 px-3 py-2 text-sm dark:border-yellow-900/60 dark:bg-yellow-500/10" data-hint-level={h.hint_level}>
                <p className="text-xs font-semibold text-yellow-900 dark:text-yellow-100">
                  💡 Level {h.hint_level} of {h.max_hint_level} · {LEVEL_NAME[h.hint_level] ?? "Hint"}
                  {n !== null ? ` · about step ${n}` : ""}
                </p>
                <p className="mt-1">{h.text}</p>
              </li>
            );
          })}
        </ol>
      )}
      {maxed ? (
        <p role="status" className="mt-3 rounded-xl bg-background px-3 py-2 text-xs text-muted">
          You&apos;ve used all three hints for this part. Try writing your next step — or ask the AI tutor
          to explain.
        </p>
      ) : (
        error && (
          <div className="mt-3">
            <ErrorNotice error={error} compact />
          </div>
        )
      )}
      {!readOnly && (
        <button
          type="button"
          onClick={onRequest}
          disabled={busy}
          className="mt-3 w-full rounded-xl bg-yellow-300 px-4 py-2 text-sm font-semibold text-teal-950 hover:bg-yellow-200 disabled:opacity-50"
        >
          {busy ? "Thinking…" : hints.length === 0 ? "Get a hint" : "Get another hint"}
        </button>
      )}
    </section>
  );
}
