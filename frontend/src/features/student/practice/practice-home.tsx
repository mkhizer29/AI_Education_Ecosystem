"use client";

import { useSearchParams } from "next/navigation";

import { DEMO } from "@/lib/demo";

import { PracticeList } from "../classroom/practice-list";
import { useTopic, useTopicQuestions } from "../lib/curriculum";
import { ErrorNotice, LoadingBlock } from "../ui/states";
import { Sticker } from "../ui/stickers";

const ID_PATTERN = /^topic_[a-z0-9_]+$/;

/** Practice (screen 3 of 3): the topic's exam-style questions. Topic from `?topic=`. */
export function PracticeHome() {
  const searchParams = useSearchParams();
  const requested = searchParams.get("topic");
  const topicId = requested && ID_PATTERN.test(requested) ? requested : DEMO.topicId;
  const topic = useTopic(topicId);
  const questions = useTopicQuestions(topicId);

  return (
    <div className="space-y-6">
      <section className="paper rise-in relative overflow-hidden rounded-[28px] border border-border bg-[var(--surface)] px-6 py-9 sm:px-10">
        <div aria-hidden className="aurora-light pointer-events-none absolute inset-0" />
        <div className="relative flex flex-wrap items-center justify-between gap-6">
          <div className="max-w-xl">
            <p className="inline-flex items-center gap-2 rounded-full bg-brand-50 px-3 py-1 text-[11px] font-bold tracking-wider text-brand-700 uppercase ring-1 ring-brand-100 dark:bg-brand-500/15 dark:text-brand-200 dark:ring-brand-500/25">
              {topic.status === "success" ? topic.data.name : "Practice"}
            </p>
            <h1 className="mt-3 font-display text-3xl font-extrabold tracking-tight sm:text-4xl">
              Practise <span className="text-gradient">exam-style</span> questions
            </h1>
            <p className="mt-2 text-[15px] text-muted">
              Original questions in the style of the exam. Work step by step — you&apos;ll get
              checks and hints as you go.
            </p>
          </div>
          <div className="relative hidden h-28 w-44 sm:block" aria-hidden>
            <Sticker kind="target" size={64} tilt={-6} className="absolute left-0 top-2" />
            <Sticker kind="pencil" size={54} tilt={9} delay={1200} className="absolute right-2 top-0" />
            <Sticker kind="check" size={42} tilt={-10} delay={2400} className="absolute bottom-0 right-12" />
          </div>
        </div>
      </section>

      {questions.status === "success" ? (
        <PracticeList questions={questions.data.questions} returnQuery={`?topic=${topicId}`} />
      ) : questions.status === "error" ? (
        <ErrorNotice error={questions.error} onRetry={questions.reload} />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div key={i} className="rounded-3xl border border-border bg-surface p-5">
              <LoadingBlock label="Loading questions" lines={3} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
