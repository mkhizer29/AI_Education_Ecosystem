"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";

import { useQuestion } from "../lib/curriculum";
import { MathExpr } from "../ui/math";
import { ComingIn, ErrorNotice, LoadingBlock } from "../ui/states";

const ID_PATTERN = /^[a-z]+_[a-z0-9_]+$/;

/**
 * Entry point into exam-style practice (P01 navigation target). Shows the real, student-safe
 * question from the curriculum API. The working area — step entry, annotations, checking and
 * hints — is P05, backed by Kabeer's practice endpoints (P13–P15).
 */
export function PracticeEntry({ questionId }: { questionId: string }) {
  const searchParams = useSearchParams();
  const question = useQuestion(questionId);

  // Only pass seeded-style IDs back into the classroom link.
  const back = new URLSearchParams();
  for (const key of ["topic", "lesson"]) {
    const value = searchParams.get(key);
    if (value && ID_PATTERN.test(value)) back.set(key, value);
  }
  const topic = back.get("topic");
  const backHref = topic ? `/student/practice?topic=${topic}` : "/student/practice";

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <Link
        href={backHref}
        className="inline-flex items-center gap-1.5 text-sm font-medium text-muted hover:text-foreground"
      >
        ← All questions
      </Link>

      {question.status === "success" ? (
        <article className="overflow-hidden rounded-3xl border border-border bg-surface paper">
          <header className="border-b border-border bg-gradient-to-r from-yellow-50 to-teal-50 px-6 py-5 dark:from-yellow-950/30 dark:to-teal-950/30">
            <p className="text-xs font-semibold uppercase tracking-wider text-yellow-800 dark:text-yellow-200">
              Exam-style practice
            </p>
            <h1 className="mt-1 text-xl font-semibold tracking-tight">{question.data.title}</h1>
            <p className="mt-1 text-xs text-muted">
              <span className="capitalize">{question.data.difficulty}</span> · {question.data.marks}{" "}
              mark{question.data.marks === 1 ? "" : "s"} · Solve for{" "}
              {question.data.answer_variables.join(", ")}
            </p>
          </header>
          <div className="space-y-4 px-6 py-6">
            <p className="text-[15px]">{question.data.prompt}</p>
            {question.data.prompt_latex && (
              <div className="rounded-xl bg-background px-4 py-3 text-lg">
                <MathExpr latex={question.data.prompt_latex} display className="!my-0" />
              </div>
            )}
            <p className="text-xs text-muted">
              Source: {question.data.source.attribution}
              {question.data.source.kind === "original" ? " (original question)" : ""}
            </p>
          </div>
        </article>
      ) : question.status === "error" ? (
        <ErrorNotice error={question.error} onRetry={question.reload} />
      ) : (
        <div className="rounded-2xl border border-border bg-surface p-6">
          <LoadingBlock label="Loading question" lines={4} />
        </div>
      )}

      <section className="rounded-2xl border border-dashed border-yellow-300 bg-yellow-50/50 px-6 py-5 dark:border-yellow-900 dark:bg-yellow-950/20">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold">Practice workspace</h2>
          <ComingIn issue="P05" />
        </div>
        <p className="mt-1.5 text-sm text-muted">
          Typing your working step by step, highlighting the question, checking each step and asking
          for hints arrive with P05. Step checking (P13), hints (P14) and saving attempts (P15) are
          built on the server by Kabeer and aren&apos;t available yet.
        </p>
      </section>
    </div>
  );
}

/** Route entry: reads `[questionId]` from the URL. */
export function PracticeEntryRoute() {
  const { questionId } = useParams<{ questionId: string }>();
  return <PracticeEntry questionId={questionId} />;
}
