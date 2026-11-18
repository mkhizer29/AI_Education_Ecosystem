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
      <section className="rise-in relative overflow-hidden rounded-[2rem] border border-yellow-300/60 bg-yellow-50 px-6 py-8 sm:px-10 dark:border-yellow-500/25 dark:bg-yellow-500/10">
        <div className="flex flex-wrap items-center justify-between gap-6">
          <div className="max-w-xl">
            <p className="text-sm font-medium text-yellow-900/70 dark:text-yellow-100/70">
              {topic.status === "success" ? topic.data.name : "Practice"}
            </p>
            <h1 className="mt-1.5 text-3xl font-semibold tracking-tight">Practise exam-style questions</h1>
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
