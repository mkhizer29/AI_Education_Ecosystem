"use client";

import { api, unwrap } from "@/lib/api/client";
import type { LessonReview, SavedLesson } from "@/lib/api/types";

import { useApiQuery } from "../lib/use-api-query";

/** The student's saved lessons, most recently active first (FYP-27). */
export function useSavedLessons(studentId: string) {
  return useApiQuery(`saved-lessons:${studentId}`, () =>
    unwrap(api.GET("/api/v1/instructor/students/{student_id}/lessons", { params: { path: { student_id: studentId } } })),
  );
}

export function useLessonReview(sessionId: string, studentId: string) {
  return useApiQuery(`lesson-review:${sessionId}:${studentId}`, () =>
    unwrap(
      api.GET("/api/v1/instructor/sessions/{session_id}/review", {
        params: { path: { session_id: sessionId }, query: { student_id: studentId } },
      }),
    ),
  );
}

/** Where to reopen a saved lesson: its lesson page, told which session to restore. */
export function resumeHref(lesson: Pick<SavedLesson, "lesson_id" | "session_id">): string | null {
  return lesson.lesson_id ? `/student/lesson/${lesson.lesson_id}?session=${lesson.session_id}` : null;
}

export function notebookHref(sessionId: string): string {
  return `/student/notes/${sessionId}`;
}

/** "2 hours ago", "yesterday", "3 Dec": short and kind to read. */
export function whenText(iso: string, now: Date = new Date()): string {
  const then = new Date(iso);
  const minutes = Math.round((now.getTime() - then.getTime()) / 60000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.round(hours / 24);
  if (days === 1) return "yesterday";
  if (days < 7) return `${days} days ago`;
  return then.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

/** The notebook as Markdown, for downloading or pasting into other notes. */
export function notebookMarkdown(review: LessonReview): string {
  const lines = [`# ${review.title}`, "", `_${review.topic_name}_`, ""];
  for (const section of review.notes) {
    lines.push(`## ${section.heading}`, "", ...section.points.map((p) => `- ${p}`), "");
  }
  const s = review.summary;
  if (s.mastered.length || s.to_revisit.length || s.corrections.length) {
    lines.push("## How it went", "");
    if (s.mastered.length) lines.push(`- Secure: ${s.mastered.join(", ")}`);
    if (s.to_revisit.length) lines.push(`- Worth another look: ${s.to_revisit.join(", ")}`);
    lines.push(`- Answers right: ${s.correct_answers} of ${s.questions_answered}`, "");
  }
  if (s.corrections.length) {
    lines.push("## Mistakes I fixed", "");
    for (const c of s.corrections) {
      lines.push(`**${c.question}**`, "", `- I said: ${c.your_answer}`, `- Why not: ${c.feedback}`);
      if (c.solution) lines.push(`- Right idea: ${c.solution}`);
      lines.push("");
    }
  }
  if (review.my_notes.trim()) lines.push("## My notes", "", review.my_notes.trim(), "");
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
}
