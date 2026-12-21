"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";

import { api, unwrap } from "@/lib/api/client";
import type { LessonReview } from "@/lib/api/types";
import { DEMO } from "@/lib/demo";

import { PlanView } from "../classroom/lesson-plan";
import { ErrorNotice, LoadingBlock } from "../ui/states";
import { MathText } from "../ui/math";
import { notebookMarkdown, resumeHref, useLessonReview, whenText } from "./saved-lessons";

const MAX_NOTES = 5000;
const SAVE_AFTER_MS = 900;

/**
 * A lesson's revision notebook (FYP-27): the board's notes, how it went (with the mistakes the
 * student fixed and the right idea), their own notes (saved as they type), the lesson plan and
 * the full transcript. Printable and downloadable. Only the lesson's own student can open it.
 */
export function NotebookPage({ sessionId, studentId = DEMO.studentId }: { sessionId: string; studentId?: string }) {
  const review = useLessonReview(sessionId, studentId);

  if (review.status === "error") {
    return (
      <div className="mx-auto max-w-xl space-y-4">
        {review.error.code === "not_found" ? (
          <div className="rounded-2xl border border-border bg-surface p-6">
            <h1 className="text-lg font-semibold">These notes aren&apos;t available</h1>
            <p className="mt-1 text-sm text-muted">The lesson doesn&apos;t exist, or it belongs to someone else.</p>
          </div>
        ) : (
          <ErrorNotice error={review.error} onRetry={review.reload} />
        )}
        <Link href="/student" className="text-sm font-medium text-brand-700 hover:underline dark:text-brand-300">
          ← Back home
        </Link>
      </div>
    );
  }
  if (review.status !== "success") {
    return (
      <div className="rounded-3xl border border-border bg-surface p-8">
        <LoadingBlock label="Opening your notes" lines={6} />
      </div>
    );
  }
  return <Notebook review={review.data} studentId={studentId} />;
}

function Notebook({ review, studentId }: { review: LessonReview; studentId: string }) {
  const resume = resumeHref(review);
  const done = review.status === "completed";
  const s = review.summary;

  const download = () => {
    const blob = new Blob([notebookMarkdown(review)], { type: "text/markdown" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${review.title.replace(/[^\w\- ]+/g, "").trim() || "lesson"} notes.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <article data-print-root className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <Link href="/student" className="text-sm font-medium text-muted hover:text-foreground print:hidden">
            ← Home
          </Link>
          <p className="mt-2 text-xs font-semibold tracking-wide text-brand-700 uppercase dark:text-brand-300">
            Revision notes · {review.topic_name}
          </p>
          <h1 className="font-display text-3xl font-extrabold tracking-tight">{review.title}</h1>
          <p className="mt-1 text-sm text-muted">
            {done ? "Finished" : "In progress"} · last studied {whenText(review.last_active_at)}
          </p>
        </div>
        <div className="flex flex-wrap gap-2 print:hidden">
          {resume && (
            <Link
              href={resume}
              className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 dark:text-[#151412]"
            >
              {done ? "Open the lesson" : "Resume the lesson"}
            </Link>
          )}
          <button type="button" onClick={download} className="rounded-lg border border-border px-3.5 py-2 text-sm font-medium hover:border-accent">
            Download
          </button>
          <button type="button" onClick={() => window.print()} className="rounded-lg border border-border px-3.5 py-2 text-sm font-medium hover:border-accent">
            Print
          </button>
        </div>
      </header>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="space-y-6">
          <section aria-labelledby="board-notes" className="board-surface rounded-2xl border border-border px-6 py-5 sm:px-8">
            <h2 id="board-notes" className="sr-only">
              Notes from the board
            </h2>
            {review.notes.length === 0 ? (
              <p className="font-hand text-xl text-muted">No notes on the board yet. They appear here as the tutor teaches.</p>
            ) : (
              <div className="space-y-5">
                {review.notes.map((section) => (
                  <section key={section.heading} className="break-inside-avoid">
                    <h3 className="board-ink font-hand text-[25px] font-bold underline decoration-2 underline-offset-4">{section.heading}</h3>
                    <ul className="mt-1.5 space-y-1 pl-1">
                      {section.points.map((point) => (
                        <li key={point} className="board-ink flex gap-2 font-hand text-[20px] leading-snug">
                          {!/^\d+\.\s/.test(point) && <span aria-hidden>•</span>}
                          <span className="min-w-0">
                            <MathText text={point} />
                          </span>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            )}
          </section>

          <section aria-labelledby="how-it-went" className="rounded-2xl border border-border bg-surface p-5">
            <h2 id="how-it-went" className="font-semibold">
              How it went
            </h2>
            <p className="mt-1 text-sm text-muted">
              {s.questions_answered === 0
                ? "No questions answered yet."
                : `${s.correct_answers} of ${s.questions_answered} answers right.`}
            </p>
            <div className="mt-3 flex flex-wrap gap-2 text-[13px]">
              {s.mastered.map((t) => (
                <span key={t} className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-100">
                  ✓ {t}
                </span>
              ))}
              {s.to_revisit.map((t) => (
                <span key={t} className="rounded-full bg-amber-50 px-2.5 py-0.5 text-amber-900 dark:bg-amber-950/50 dark:text-amber-100">
                  ↻ Worth another look: {t}
                </span>
              ))}
            </div>
            {s.corrections.length > 0 && (
              <div className="mt-5">
                <h3 className="text-sm font-semibold">Mistakes you fixed</h3>
                <ol className="mt-2 space-y-3">
                  {s.corrections.map((c, i) => (
                    <li key={i} className="break-inside-avoid rounded-xl border border-border p-3.5 text-sm">
                      <p className="text-xs text-muted">{c.part}</p>
                      <p className="mt-0.5 font-medium">
                        <MathText text={c.question} />
                      </p>
                      <p className="mt-2">
                        <span className="font-medium text-[#b42318] dark:text-red-300">You said:</span> {c.your_answer}
                      </p>
                      <p className="mt-1 text-muted">
                        <MathText text={c.feedback} />
                      </p>
                      {c.misconception && <p className="mt-1 text-xs text-muted">Common mix-up: {c.misconception}</p>}
                      <p className="mt-2">
                        {c.solution ? (
                          <>
                            <span className="font-medium text-emerald-700 dark:text-emerald-300">The right idea:</span>{" "}
                            <MathText text={c.solution} />
                          </>
                        ) : (
                          <span className="text-muted">You&apos;re still working on this one. The answer appears here once you&apos;ve finished it.</span>
                        )}
                      </p>
                    </li>
                  ))}
                </ol>
              </div>
            )}
          </section>

          <details className="rounded-2xl border border-border bg-surface p-5 print:hidden">
            <summary className="cursor-pointer font-semibold">Full transcript ({review.transcript.length} messages)</summary>
            <ol className="mt-3 space-y-3" aria-label="Transcript">
              {review.transcript.map((line, i) => (
                <li key={i} className="text-sm">
                  <p className="text-xs text-muted">
                    {line.role === "instructor" ? "Tutor" : line.input_mode === "voice" ? "You (spoken)" : "You"} ·{" "}
                    {new Date(line.at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}
                  </p>
                  <div className="mt-0.5 space-y-1.5 whitespace-pre-line leading-relaxed">
                    <MathText text={line.text} />
                  </div>
                </li>
              ))}
            </ol>
          </details>
        </div>

        <aside className="space-y-6 lg:sticky lg:top-4">
          <MyNotesBox sessionId={review.session_id} studentId={studentId} initial={review.my_notes} />
          {review.plan && (
            <section className="rounded-2xl border border-border bg-surface p-5 print:hidden">
              <PlanView plan={review.plan} />
            </section>
          )}
        </aside>
      </div>
    </article>
  );
}

type SaveState = { kind: "idle" } | { kind: "saving" } | { kind: "saved"; at: string } | { kind: "failed" };

/**
 * The student's own notes: saved as they type (after a short pause), with a copy kept in this
 * browser until the server has it, so nothing typed is lost to a dropped connection.
 */
export function MyNotesBox({ sessionId, studentId, initial }: { sessionId: string; studentId: string; initial: string }) {
  const backupKey = `aiee.my-notes:${studentId}:${sessionId}`;
  const [text, setText] = useState(initial);
  const [save, setSave] = useState<SaveState>({ kind: "idle" });
  const saved = useRef(initial);

  const persist = useCallback(async (value: string) => {
    if (value === saved.current) return;
    setSave({ kind: "saving" });
    try {
      const result = await unwrap(
        api.PUT("/api/v1/instructor/sessions/{session_id}/my-notes", {
          params: { path: { session_id: sessionId } },
          body: { student_id: studentId, text: value },
        }),
      );
      saved.current = result.text;
      setSave({ kind: "saved", at: result.updated_at });
      try {
        window.localStorage.removeItem(backupKey);
      } catch {
        // storage unavailable
      }
    } catch {
      setSave({ kind: "failed" });
    }
  }, [backupKey, sessionId, studentId]);

  // Unsaved notes left in this browser (a dropped connection, a closed tab) come back.
  useEffect(() => {
    let backup: string | null = null;
    try {
      backup = window.localStorage.getItem(backupKey);
    } catch {
      backup = null;
    }
    if (backup === null || backup === initial) return;
    const id = window.setTimeout(() => {
      setText(backup);
      void persist(backup);
    }, 0);
    return () => window.clearTimeout(id);
  }, [backupKey, initial, persist]);

  useEffect(() => {
    if (text === saved.current) return;
    try {
      window.localStorage.setItem(backupKey, text);
    } catch {
      // storage unavailable: the server save still happens
    }
    const id = window.setTimeout(() => void persist(text), SAVE_AFTER_MS);
    return () => window.clearTimeout(id);
  }, [backupKey, text, persist]);

  const status =
    save.kind === "saving"
      ? "Saving…"
      : save.kind === "saved"
        ? `Saved ${new Date(save.at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}`
        : save.kind === "failed"
          ? "Not saved yet. Kept on this device."
          : text
            ? "Saved"
            : "";

  return (
    <section aria-labelledby="my-notes-title" className="rounded-2xl border border-border bg-surface p-5">
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="my-notes-title" className="font-semibold">
          My notes
        </h2>
        <span role="status" className={`text-xs ${save.kind === "failed" ? "text-amber-800 dark:text-amber-200" : "text-muted"}`}>
          {status}
          {save.kind === "failed" && (
            <button type="button" onClick={() => void persist(text)} className="ml-2 font-medium underline print:hidden">
              Try again
            </button>
          )}
        </span>
      </div>
      <label htmlFor="my-notes" className="sr-only">
        My notes for this lesson
      </label>
      <textarea
        id="my-notes"
        value={text}
        maxLength={MAX_NOTES}
        onChange={(e) => setText(e.target.value)}
        rows={8}
        placeholder="Your own words: what clicked, what to ask next time, a memory trick…"
        className="mt-2 w-full resize-y rounded-lg border border-border bg-background/40 px-3 py-2 text-[15px] leading-relaxed outline-none placeholder:text-muted focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/20 print:border-0 print:p-0"
      />
      <p className="mt-1 text-right text-[11px] text-muted print:hidden">
        {text.length}/{MAX_NOTES}
      </p>
    </section>
  );
}
