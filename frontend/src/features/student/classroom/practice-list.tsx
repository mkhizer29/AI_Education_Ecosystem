"use client";

import Link from "next/link";

import type { Question } from "@/lib/api/types";

import { MathExpr } from "../ui/math";
import { EmptyState } from "../ui/states";

const DIFFICULTY: Record<Question["difficulty"], string> = {
  easy: "bg-emerald-50 text-emerald-800 dark:bg-emerald-950/50 dark:text-emerald-200",
  medium: "bg-amber-50 text-amber-900 dark:bg-amber-950/50 dark:text-amber-200",
  hard: "bg-rose-50 text-rose-800 dark:bg-rose-950/50 dark:text-rose-200",
};

/** Exam-style questions for the topic, linking into the practice workspace (P05). */
export function PracticeList({
  questions,
  returnQuery,
}: {
  questions: Question[];
  /** `topic`/`lesson` query string so the practice page can link back to this lesson. */
  returnQuery: string;
}) {
  if (questions.length === 0) {
    return (
      <EmptyState title="No practice questions yet">
        Questions for this topic will appear here once they are added to the curriculum.
      </EmptyState>
    );
  }
  return (
    <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {questions.map((q, i) => (
        <li key={q.question_id}>
          <Link
            href={`/student/practice/${q.question_id}${returnQuery}`}
            className="group flex h-full flex-col rounded-2xl border border-border bg-surface p-4 shadow-xs transition-all hover:-translate-y-0.5 hover:border-orange-300 hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-400 dark:hover:border-orange-700"
          >
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-medium text-muted">Question {i + 1}</span>
              <span className="flex items-center gap-1.5">
                <span className={`rounded-full px-2 py-0.5 font-medium capitalize ${DIFFICULTY[q.difficulty]}`}>
                  {q.difficulty}
                </span>
                <span className="text-muted">
                  {q.marks} mark{q.marks === 1 ? "" : "s"}
                </span>
              </span>
            </div>
            <p className="mt-2 font-semibold">{q.title}</p>
            <div className="mt-1 text-sm text-foreground/80">
              {q.prompt_latex ? <MathExpr latex={q.prompt_latex} /> : q.prompt}
            </div>
            <span className="mt-auto pt-4 text-sm font-semibold text-orange-700 group-hover:text-orange-800 dark:text-orange-300">
              Practise this question →
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
