"use client";

import Link from "next/link";
import type { CSSProperties } from "react";
import { useRouter, useSearchParams } from "next/navigation";

import { DEMO } from "@/lib/demo";

import { CurriculumPicker } from "../classroom/curriculum-picker";
import {
  listTopicPaths,
  useCatalog,
  useDemoIdentities,
  useTopic,
  useTopicQuestions,
} from "../lib/curriculum";
import { ErrorNotice, LoadingBlock } from "../ui/states";

/**
 * Student home (screen 1 of 3): pick a course and topic, see what the topic covers, then go
 * into a lesson (screen 2) or practice (screen 3). Topic choice lives in `?topic=`.
 */
export function StudentHome() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const urlTopic = searchParams.get("topic");
  const catalog = useCatalog();
  const identities = useDemoIdentities();

  let topicId: string | null = null;
  let topicMissing = false;
  if (catalog.status === "success") {
    const ids = listTopicPaths(catalog.data).map((p) => p.topicId);
    if (urlTopic && ids.includes(urlTopic)) topicId = urlTopic;
    else {
      topicMissing = urlTopic !== null;
      topicId = ids.includes(DEMO.topicId) ? DEMO.topicId : (ids[0] ?? null);
    }
  }
  const topic = useTopic(topicId);
  const questions = useTopicQuestions(topicId);

  const displayName =
    identities.status === "success"
      ? identities.data.students.find((s) => s.user_id === DEMO.studentId)?.display_name
      : undefined;
  const firstName = displayName?.split(/[\s(]/)[0];
  const firstLessonId =
    topic.status === "success" ? (topic.data.lessons[0]?.lesson_id ?? null) : null;

  return (
    <div className="space-y-8">
      {/* Greeting */}
      <header className="rise-in border-b border-border pb-5">
        <p className="text-sm text-muted">{todayLabel()}</p>
        <h1 className="mt-1 font-display text-3xl font-semibold sm:text-[34px]">
          {greeting()}
          {firstName ? `, ${firstName}` : ""}.
        </h1>
      </header>

      {/* Continue: the one thing to do next */}
      <section
        className="rise-in grid gap-6 rounded-xl border border-border bg-surface p-6 sm:grid-cols-[1fr_auto] sm:items-center sm:p-7"
        style={{ "--delay": "40ms" } as CSSProperties}
      >
        <div className="min-w-0">
          <p className="text-xs font-semibold tracking-wide text-accent uppercase">
            Continue where you left off
          </p>
          <h2 className="mt-2 font-display text-2xl font-semibold">
            {topic.status === "success" ? topic.data.name : "Your next lesson"}
          </h2>
          <p className="mt-1.5 max-w-prose text-[15px] leading-relaxed text-muted">
            {topic.status === "success" ? topic.data.description : "Pick a topic below to begin."}
          </p>
          <ul className="mt-4 flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted">
            <li>One idea at a time</li>
            <li>A worked example, then your turn</li>
            <li>Hints when you need them</li>
          </ul>
        </div>
        {firstLessonId && (
          <Link
            href={`/student/lesson/${firstLessonId}`}
            className="inline-flex items-center justify-center gap-2 rounded-lg bg-accent px-5 py-3 text-sm font-semibold text-white hover:bg-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent dark:text-[#151412]"
          >
            Continue lesson <span aria-hidden>→</span>
          </Link>
        )}
      </section>

      {/* Other ways in */}
      <section aria-label="Other ways in" className="grid gap-3 sm:grid-cols-2">
        {[
          { title: "Ask the tutor", text: "Stuck on something? Ask by typing or speaking.", href: firstLessonId ? `/student/lesson/${firstLessonId}` : "/student" },
          { title: "Practice questions", text: "Exam-style questions, checked line by line.", href: topicId ? `/student/practice?topic=${topicId}` : "/student/practice" },
        ].map((tile, i) => (
          <Link
            key={tile.title}
            href={tile.href}
            className="rise-in group flex items-center justify-between gap-4 rounded-xl border border-border bg-surface px-5 py-4 hover:border-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            style={{ "--delay": `${80 + i * 40}ms` } as CSSProperties}
          >
            <span className="min-w-0">
              <span className="block font-semibold">{tile.title}</span>
              <span className="block text-sm text-muted">{tile.text}</span>
            </span>
            <span aria-hidden className="text-muted group-hover:text-accent">→</span>
          </Link>
        ))}
      </section>

      {/* Step 1: course */}
      <section className="rise-in rounded-3xl border border-border bg-surface p-6 paper" style={{ "--delay": "80ms" } as CSSProperties}>
        <StepHeading step={1} title="Choose your course" />
        <div className="mt-4">
          {catalog.status === "success" && topicId ? (
            <CurriculumPicker
              catalog={catalog.data}
              topicId={topicId}
              onTopicChange={(id) => router.replace(`/student?topic=${id}`, { scroll: false })}
            />
          ) : catalog.status === "error" ? (
            <ErrorNotice error={catalog.error} onRetry={catalog.reload} />
          ) : catalog.status === "success" ? (
            <p className="text-sm text-muted">No courses are available yet.</p>
          ) : (
            <LoadingBlock label="Loading courses" lines={2} />
          )}
          {topicMissing && (
            <p role="status" className="mt-3 text-xs text-amber-800 dark:text-amber-200">
              The topic in the link wasn&apos;t found, so the default topic is shown instead.
            </p>
          )}
        </div>
      </section>

      {/* Step 2: topic + lessons */}
      {topicId && (
        <section className="rise-in space-y-4" style={{ "--delay": "160ms" } as CSSProperties}>
          <StepHeading step={2} title="Pick a lesson" />
          {topic.status === "error" ? (
            <ErrorNotice error={topic.error} onRetry={topic.reload} />
          ) : topic.status !== "success" ? (
            <div className="rounded-3xl border border-border bg-surface p-6">
              <LoadingBlock label="Loading topic" lines={4} />
            </div>
          ) : (
            <div className="grid gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
              <article className="rounded-3xl border border-border bg-surface p-6 paper">
                <p className="text-xs font-medium uppercase tracking-wider text-muted">
                  {topic.data.qualification.name} · {topic.data.subject.name}
                </p>
                <h2 className="mt-1.5 font-display text-xl font-semibold">{topic.data.name}</h2>
                <p className="mt-2 text-sm leading-relaxed text-muted">{topic.data.description}</p>
                {topic.data.objectives.length > 0 && (
                  <>
                    <h3 className="mt-5 text-sm font-semibold">You&apos;ll learn to</h3>
                    <ul className="mt-2 space-y-2">
                      {topic.data.objectives.map((o) => (
                        <li key={o.objective_id} className="flex gap-2.5 text-sm">
                          <span aria-hidden className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-brand-100 text-brand-800 dark:bg-brand-900 dark:text-brand-100">
                            <svg viewBox="0 0 16 16" className="size-3" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M3.5 8.5l3 3 6-7" /></svg>
                          </span>
                          <span className="text-foreground/85">{o.description}</span>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
                {topic.data.concepts.length > 0 && (
                  <ul className="mt-5 flex flex-wrap gap-1.5">
                    {topic.data.concepts.map((c) => (
                      <li key={c.concept_id} title={c.description} className="rounded border border-border px-2 py-0.5 text-xs text-muted">
                        {c.name}
                      </li>
                    ))}
                  </ul>
                )}
              </article>

              <div className="flex flex-col gap-4">
                {topic.data.lessons.length === 0 ? (
                  <div className="rounded-3xl border border-dashed border-border p-6 text-center text-sm text-muted">
                    No lessons for this topic yet.
                  </div>
                ) : (
                  topic.data.lessons.map((lesson, i) => (
                    <Link
                      key={lesson.lesson_id}
                      href={`/student/lesson/${lesson.lesson_id}`}
                      className="lift group flex items-center gap-4 rounded-3xl border border-border bg-surface p-5 paper hover:border-brand-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block text-xs font-medium text-muted">Lesson {i + 1} · guided, about 15 minutes</span>
                        <span className="mt-0.5 block font-semibold">{lesson.title}</span>
                      </span>
                      <span className="rounded-lg border border-accent px-4 py-2 text-sm font-semibold text-accent group-hover:bg-accent group-hover:text-white">
                        Start
                      </span>
                    </Link>
                  ))
                )}

                <Link
                  href={`/student/practice?topic=${topicId}`}
                  className="lift group flex items-center gap-4 rounded-3xl border border-sun-300/70 bg-sun-50 p-5 hover:border-sun-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600 dark:border-sun-500/30 dark:bg-sun-500/10"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs font-medium text-sun-900/70 dark:text-sun-100/70">When you&apos;re ready</span>
                    <span className="mt-0.5 block font-semibold">
                      Practise exam-style questions
                      {questions.status === "success" && ` (${questions.data.questions.length})`}
                    </span>
                  </span>
                  <span aria-hidden className="text-xl transition-transform group-hover:translate-x-1">→</span>
                </Link>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

function todayLabel(): string {
  return new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });
}

function greeting(): string {
  const hour = new Date().getHours();
  return hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
}

function StepHeading({ step, title }: { step: number; title: string }) {
  return (
    <h2 className="flex items-baseline gap-2 font-display text-xl font-semibold">
      <span className="font-display text-base text-muted">
        {step}.
      </span>
      {title}
    </h2>
  );
}
