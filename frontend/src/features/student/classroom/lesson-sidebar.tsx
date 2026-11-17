"use client";

import type { TopicDetail } from "@/lib/api/types";

import { EmptyState } from "../ui/states";

/** Lesson navigation plus the topic's objectives and concepts (from `TopicDetail`). */
export function LessonSidebar({
  topic,
  lessonId,
  onLessonChange,
}: {
  topic: TopicDetail;
  lessonId: string | null;
  onLessonChange: (lessonId: string) => void;
}) {
  return (
    <nav aria-label="Lesson navigation" className="space-y-6">
      <section>
        <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">Lessons</h2>
        {topic.lessons.length === 0 ? (
          <EmptyState title="No lessons yet">This topic has no lessons in the curriculum.</EmptyState>
        ) : (
          <ol className="space-y-1">
            {topic.lessons.map((lesson, i) => {
              const active = lesson.lesson_id === lessonId;
              return (
                <li key={lesson.lesson_id}>
                  <button
                    type="button"
                    onClick={() => onLessonChange(lesson.lesson_id)}
                    aria-current={active ? "page" : undefined}
                    className={`flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left text-sm transition-colors focus-visible:outline-2 focus-visible:outline-violet-500 ${
                      active
                        ? "bg-violet-50 font-medium text-violet-900 dark:bg-violet-950/50 dark:text-violet-100"
                        : "hover:bg-border/50"
                    }`}
                  >
                    <span
                      className={`mt-0.5 grid size-5 shrink-0 place-items-center rounded-full text-[11px] font-semibold ${
                        active
                          ? "bg-violet-600 text-white dark:bg-violet-500"
                          : "bg-border text-muted"
                      }`}
                    >
                      {i + 1}
                    </span>
                    <span>{lesson.title}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        )}
      </section>

      {topic.objectives.length > 0 && (
        <section>
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">
            You will learn to
          </h2>
          <ul className="space-y-2 text-sm">
            {topic.objectives.map((o) => (
              <li key={o.objective_id} className="flex gap-2.5">
                <span
                  aria-hidden
                  className="mt-1.5 size-1.5 shrink-0 rounded-full bg-orange-400 dark:bg-orange-300"
                />
                <span className="text-foreground/85">{o.description}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {topic.concepts.length > 0 && (
        <section>
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">
            Key ideas
          </h2>
          <ul className="flex flex-wrap gap-1.5">
            {topic.concepts.map((c) => (
              <li
                key={c.concept_id}
                title={c.description}
                className="rounded-full border border-border px-2.5 py-1 text-xs text-foreground/80"
              >
                {c.name}
              </li>
            ))}
          </ul>
        </section>
      )}
    </nav>
  );
}
