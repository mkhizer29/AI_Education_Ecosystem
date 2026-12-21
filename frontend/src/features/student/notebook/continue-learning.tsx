"use client";

import Link from "next/link";
import type { CSSProperties } from "react";

import type { SavedLesson } from "@/lib/api/types";

import { ErrorNotice } from "../ui/states";
import { notebookHref, resumeHref, useSavedLessons, whenText } from "./saved-lessons";

const SHOWN = 4;

/**
 * "Continue learning": the student's saved lessons (FYP-27), newest first. Each one resumes at the
 * exact step it was left at (on any device) or opens its revision notebook. Hidden until there is
 * a lesson to show, so a first visit isn't cluttered.
 */
export function ContinueLearning({ studentId }: { studentId: string }) {
  const saved = useSavedLessons(studentId);
  if (saved.status === "error") {
    return (
      <section aria-labelledby="continue-title" className="space-y-3">
        <h2 id="continue-title" className="text-lg font-bold tracking-tight">
          Continue learning
        </h2>
        <ErrorNotice error={saved.error} onRetry={saved.reload} compact />
      </section>
    );
  }
  if (saved.status !== "success" || saved.data.lessons.length === 0) return null;
  const groups = byLesson(saved.data.lessons);
  const lessons = groups.slice(0, SHOWN);
  return (
    <section aria-labelledby="continue-title" className="rise-in space-y-3" style={{ "--delay": "70ms" } as CSSProperties}>
      <div className="flex items-baseline justify-between gap-3">
        <h2 id="continue-title" className="text-lg font-bold tracking-tight">
          Continue learning
        </h2>
        {groups.length > SHOWN && <span className="text-xs text-muted">{groups.length - SHOWN} more saved</span>}
      </div>
      <ul className="grid gap-3 md:grid-cols-2">
        {lessons.map(([lesson, ...earlier]) => (
          <LessonCard key={lesson.session_id} lesson={lesson} earlier={earlier} />
        ))}
      </ul>
    </section>
  );
}

/** One card per lesson: its latest session first, then earlier ones (e.g. after "Start over"). */
function byLesson(lessons: SavedLesson[]): SavedLesson[][] {
  const groups = new Map<string, SavedLesson[]>();
  for (const lesson of lessons) {
    const key = `${lesson.topic_id}:${lesson.lesson_id ?? lesson.session_id}`;
    groups.set(key, [...(groups.get(key) ?? []), lesson]);
  }
  return [...groups.values()];
}

function LessonCard({ lesson, earlier }: { lesson: SavedLesson; earlier: SavedLesson[] }) {
  const done = lesson.status === "completed";
  const resume = resumeHref(lesson);
  const { parts_done, parts_total, percent } = lesson.progress;
  return (
    <li className="paper flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4">
      <div className="min-w-0">
        <p className="text-xs text-muted">
          {lesson.topic_name} · {whenText(lesson.last_active_at)}
        </p>
        <h3 className="mt-0.5 truncate font-semibold" title={lesson.title}>
          {lesson.title}
        </h3>
        <p className="mt-1 line-clamp-2 text-[13px] leading-snug text-muted">{lesson.resume_at}</p>
      </div>
      <div className="flex items-center gap-2" aria-label={`${parts_done} of ${parts_total} parts done`}>
        <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-border">
          <span className={`block h-full ${done ? "bg-emerald-500" : "bg-accent"}`} style={{ width: `${percent}%` }} />
        </span>
        <span className="text-xs tabular-nums text-muted">{done ? "Done" : `${parts_done}/${parts_total}`}</span>
      </div>
      <div className="mt-auto flex flex-wrap gap-2">
        {resume && (
          <Link
            href={resume}
            className={`rounded-lg px-3.5 py-1.5 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
              done ? "border border-border hover:border-accent" : "bg-accent text-white hover:bg-brand-700 dark:text-[#151412]"
            }`}
          >
            {done ? "Open lesson" : "Resume"}
            <span className="sr-only">: {lesson.title}</span>
          </Link>
        )}
        <Link
          href={notebookHref(lesson.session_id)}
          className="rounded-lg border border-border px-3.5 py-1.5 text-sm font-medium hover:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Revision notes{lesson.has_my_notes ? " ✎" : ""}
          <span className="sr-only">: {lesson.title}</span>
        </Link>
      </div>
      {earlier.length > 0 && (
        <details className="text-xs text-muted">
          <summary className="cursor-pointer hover:text-foreground">
            {earlier.length} earlier session{earlier.length === 1 ? "" : "s"}
          </summary>
          <ul className="mt-1.5 space-y-1">
            {earlier.map((e) => (
              <li key={e.session_id}>
                <Link href={notebookHref(e.session_id)} className="hover:text-foreground hover:underline">
                  Notes from {whenText(e.last_active_at)} · {e.status === "completed" ? "finished" : `${e.progress.parts_done}/${e.progress.parts_total} parts`}
                  {e.has_my_notes ? " ✎" : ""}
                </Link>
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}
