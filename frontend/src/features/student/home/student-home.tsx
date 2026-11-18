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
import { Sticker } from "../ui/stickers";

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
      <header className="rise-in">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
          {greeting()}
          {firstName ? `, ${firstName}` : ""}
        </h1>
        <p className="mt-1 text-sm text-muted">Your AI-powered learning space.</p>
      </header>

      {/* Banner */}
      <section className="rise-in relative overflow-hidden rounded-3xl bg-[#0f3b38] px-6 py-8 text-teal-50 sm:px-10" style={{ "--delay": "60ms" } as CSSProperties}>
        <div aria-hidden className="pointer-events-none absolute -right-10 -top-16 size-64 rounded-full bg-yellow-300/25 blur-3xl" />
        <div aria-hidden className="pointer-events-none absolute -bottom-20 right-48 size-56 rounded-full bg-teal-400/25 blur-3xl" />
        <div className="relative flex flex-wrap items-center justify-between gap-8">
          <div className="max-w-md">
            <p className="text-xs font-medium uppercase tracking-wider text-yellow-300">
              {topic.status === "success" ? topic.data.name : "Your lesson"}
            </p>
            <h2 className="mt-2 text-3xl font-semibold leading-tight tracking-tight">
              Learn smarter with AI
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-teal-50/75">
              Talk it through with your AI tutor, watch the steps on the whiteboard, then practise.
            </p>
            {firstLessonId && (
              <Link
                href={`/student/lesson/${firstLessonId}`}
                className="mt-5 inline-flex items-center gap-2 rounded-full bg-yellow-300 px-5 py-2.5 text-sm font-semibold text-teal-950 transition-colors hover:bg-yellow-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-yellow-300"
              >
                Continue learning <span aria-hidden>→</span>
              </Link>
            )}
          </div>
          <div className="relative hidden h-40 w-64 sm:block" aria-hidden>
            <Sticker kind="bulb" size={72} tilt={-8} className="absolute left-2 top-0" />
            <Sticker kind="equation" size={64} tilt={6} delay={900} className="absolute right-6 top-4" />
            <Sticker kind="pencil" size={58} tilt={10} delay={1800} className="absolute bottom-0 left-20" />
            <Sticker kind="star" size={44} tilt={-12} delay={2600} className="absolute bottom-6 right-0" />
          </div>
        </div>
      </section>

      {/* Quick actions */}
      <section aria-label="Quick actions" className="grid gap-3 sm:grid-cols-3">
        {[
          { kind: "chat" as const, title: "AI Tutor", text: "Ask questions by text or voice", href: firstLessonId ? `/student/lesson/${firstLessonId}` : "/student" },
          { kind: "pencil" as const, title: "Whiteboard", text: "See the steps and add your notes", href: firstLessonId ? `/student/lesson/${firstLessonId}` : "/student" },
          { kind: "target" as const, title: "Practice", text: "Exam-style questions", href: topicId ? `/student/practice?topic=${topicId}` : "/student/practice" },
        ].map((tile, i) => (
          <Link
            key={tile.title}
            href={tile.href}
            className="rise-in lift paper flex items-center gap-4 rounded-2xl border border-border bg-surface p-4 hover:border-teal-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600"
            style={{ "--delay": `${100 + i * 50}ms` } as CSSProperties}
          >
            <Sticker kind={tile.kind} size={44} tilt={i % 2 ? 6 : -6} float={false} />
            <span className="min-w-0">
              <span className="block font-semibold">{tile.title}</span>
              <span className="block text-xs text-muted">{tile.text}</span>
            </span>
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
                <h2 className="mt-1.5 text-xl font-semibold tracking-tight">{topic.data.name}</h2>
                <p className="mt-2 text-sm leading-relaxed text-muted">{topic.data.description}</p>
                {topic.data.objectives.length > 0 && (
                  <>
                    <h3 className="mt-5 text-sm font-semibold">You&apos;ll learn to</h3>
                    <ul className="mt-2 space-y-2">
                      {topic.data.objectives.map((o) => (
                        <li key={o.objective_id} className="flex gap-2.5 text-sm">
                          <span aria-hidden className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full bg-teal-100 text-teal-800 dark:bg-teal-900 dark:text-teal-100">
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
                      <li key={c.concept_id} title={c.description} className="rounded-full bg-yellow-100 px-3 py-1 text-xs font-medium text-yellow-900 dark:bg-yellow-500/15 dark:text-yellow-100">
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
                      className="lift group flex items-center gap-4 rounded-3xl border border-border bg-surface p-5 paper hover:border-teal-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600"
                    >
                      <Sticker kind="chat" size={52} tilt={-6} float={false} />
                      <span className="min-w-0 flex-1">
                        <span className="block text-xs font-medium text-muted">Lesson {i + 1} · with your AI instructor</span>
                        <span className="mt-0.5 block font-semibold">{lesson.title}</span>
                      </span>
                      <span className="rounded-full bg-teal-700 px-4 py-2 text-sm font-semibold text-white transition-colors group-hover:bg-teal-800 dark:bg-teal-400 dark:text-teal-950">
                        Start
                      </span>
                    </Link>
                  ))
                )}

                <Link
                  href={`/student/practice?topic=${topicId}`}
                  className="lift group flex items-center gap-4 rounded-3xl border border-yellow-300/70 bg-yellow-50 p-5 hover:border-yellow-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600 dark:border-yellow-500/30 dark:bg-yellow-500/10"
                >
                  <Sticker kind="target" size={52} tilt={8} float={false} />
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs font-medium text-yellow-900/70 dark:text-yellow-100/70">When you&apos;re ready</span>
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

function greeting(): string {
  const hour = new Date().getHours();
  return hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
}

function StepHeading({ step, title }: { step: number; title: string }) {
  return (
    <h2 className="flex items-center gap-3 text-lg font-semibold tracking-tight">
      <span className="grid size-7 place-items-center rounded-full bg-teal-700 text-sm text-white dark:bg-teal-400 dark:text-teal-950">
        {step}
      </span>
      {title}
    </h2>
  );
}
