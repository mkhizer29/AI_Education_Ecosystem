"use client";

import { useState } from "react";

import type { Lesson } from "@/lib/api/types";

import { MathExpr } from "../ui/math";
import { ComingIn, EmptyState } from "../ui/states";

type WorkedExample = Lesson["worked_examples"][number];

const BOARD_TOOLS = [
  { id: "pen", label: "Pen", icon: "M4 20l4-1 10-10-3-3L5 16l-1 4z" },
  { id: "highlighter", label: "Highlighter", icon: "M9 15l-4 4h6l1-1M14 4l6 6-8 8-6-6 8-8z" },
  { id: "eraser", label: "Eraser", icon: "M8 20h12M4 15l9-9 6 6-6 6H8l-4-3z" },
];

/**
 * Central teaching area. In P01 it presents the lesson's real curriculum content (summary and
 * step-by-step worked examples). Rendering instructor whiteboard actions and student
 * annotations is P04; the toolbar shows where those tools will live.
 */
export function TeachingBoard({ lesson }: { lesson: Lesson }) {
  const [exampleIndex, setExampleIndex] = useState(0);
  const example = lesson.worked_examples[exampleIndex];

  return (
    <section
      aria-labelledby="board-title"
      className="flex min-h-[28rem] flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-sm lg:min-h-[max(32rem,calc(100dvh-9rem))]"
    >
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3">
        <div className="min-w-0">
          <p className="text-xs font-medium text-violet-700 dark:text-violet-300">Teaching board</p>
          <h2 id="board-title" className="truncate text-base font-semibold">
            {lesson.title}
          </h2>
        </div>
        <div className="flex items-center gap-2">
          <div
            role="toolbar"
            aria-label="Whiteboard tools (coming in P04)"
            className="flex items-center gap-0.5 rounded-lg border border-border p-0.5"
          >
            {BOARD_TOOLS.map((tool) => (
              <button
                key={tool.id}
                type="button"
                disabled
                title={`${tool.label} — coming in P04`}
                aria-label={`${tool.label} (coming in P04)`}
                className="grid size-8 place-items-center rounded-md text-muted disabled:cursor-not-allowed disabled:opacity-60"
              >
                <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
                  <path d={tool.icon} />
                </svg>
              </button>
            ))}
          </div>
          <ComingIn issue="P04" className="hidden sm:inline-flex" />
        </div>
      </header>

      <div className="board-surface flex-1 space-y-6 px-5 py-6 sm:px-8">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted">In this lesson</p>
          <p className="mt-1.5 text-[15px] leading-relaxed text-foreground/90">{lesson.summary}</p>
        </div>

        {lesson.worked_examples.length === 0 || !example ? (
          <EmptyState title="No worked examples yet">
            This lesson doesn&apos;t include a worked example in the curriculum.
          </EmptyState>
        ) : (
          <div className="space-y-4">
            {lesson.worked_examples.length > 1 && (
              <div role="tablist" aria-label="Worked examples" className="flex flex-wrap gap-1.5">
                {lesson.worked_examples.map((ex, i) => (
                  <button
                    key={ex.title}
                    type="button"
                    role="tab"
                    aria-selected={i === exampleIndex}
                    onClick={() => setExampleIndex(i)}
                    className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                      i === exampleIndex
                        ? "bg-violet-600 text-white dark:bg-violet-500"
                        : "border border-border text-muted hover:text-foreground"
                    }`}
                  >
                    Example {i + 1}
                  </button>
                ))}
              </div>
            )}
            <WorkedExampleSteps key={`${lesson.lesson_id}:${exampleIndex}`} example={example} />
          </div>
        )}
      </div>

      <footer className="border-t border-border bg-background/60 px-5 py-2.5 text-xs text-muted">
        Worked example from the curriculum. The AI instructor&apos;s board steps appear here in
        P04.
      </footer>
    </section>
  );
}

function WorkedExampleSteps({ example }: { example: WorkedExample }) {
  const [shown, setShown] = useState(1);
  const total = example.steps.length;
  const done = shown >= total;

  return (
    <div>
      <div className="rounded-xl border border-orange-200/80 bg-orange-50/70 px-4 py-3 dark:border-orange-900/50 dark:bg-orange-950/30">
        <p className="text-xs font-semibold text-orange-800 dark:text-orange-200">
          Worked example · {example.title}
        </p>
        <div className="mt-1.5 text-[15px]">
          {example.problem_latex ? (
            <MathExpr latex={example.problem_latex} display className="!my-1 !text-left" />
          ) : (
            <p>{example.problem}</p>
          )}
        </div>
      </div>

      <ol className="mt-4 space-y-2" aria-live="polite">
        {example.steps.slice(0, shown).map((step, i) => (
          <li
            key={step.index}
            className="board-step grid grid-cols-[2rem_1fr] items-start gap-3 rounded-xl px-2 py-2 sm:grid-cols-[2rem_minmax(8rem,auto)_1fr] sm:items-center"
          >
            <span className="grid size-7 place-items-center rounded-full bg-violet-100 text-xs font-semibold text-violet-800 dark:bg-violet-950 dark:text-violet-200">
              {i + 1}
            </span>
            <span className="text-lg">
              {step.latex ? <MathExpr latex={step.latex} /> : <code>{step.expression}</code>}
            </span>
            <span className="col-start-2 text-sm text-muted sm:col-start-3">{step.explanation}</span>
          </li>
        ))}
      </ol>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setShown((n) => Math.max(1, n - 1))}
          disabled={shown <= 1}
          className="rounded-lg border border-border px-3 py-1.5 text-sm font-medium hover:bg-border/40 disabled:cursor-not-allowed disabled:opacity-40"
        >
          Previous step
        </button>
        <button
          type="button"
          onClick={() => setShown((n) => Math.min(total, n + 1))}
          disabled={done}
          className="rounded-lg bg-violet-600 px-3.5 py-1.5 text-sm font-medium text-white shadow-sm hover:bg-violet-700 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-violet-500 dark:hover:bg-violet-400"
        >
          Next step
        </button>
        {!done && (
          <button
            type="button"
            onClick={() => setShown(total)}
            className="px-2 py-1.5 text-sm font-medium text-muted hover:text-foreground"
          >
            Show all
          </button>
        )}
        <span className="ml-auto text-xs text-muted">
          Step {Math.min(shown, total)} of {total}
        </span>
      </div>
    </div>
  );
}
