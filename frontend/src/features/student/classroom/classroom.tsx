"use client";

import { useRouter, useSearchParams } from "next/navigation";

import { DEMO } from "@/lib/demo";

import {
  listTopicPaths,
  useCatalog,
  useDemoIdentities,
  useLesson,
  useTopic,
  useTopicQuestions,
} from "../lib/curriculum";
import { ErrorNotice, LoadingBlock } from "../ui/states";
import { ConversationPanel } from "./conversation-panel";
import { CurriculumPicker } from "./curriculum-picker";
import { LessonSidebar } from "./lesson-sidebar";
import { PracticeList } from "./practice-list";
import { TeachingBoard } from "./teaching-board";

/**
 * Student classroom (P01). Selection lives in the URL (`?topic=&lesson=`) so a lesson can be
 * linked to and returned to from practice. All curriculum data comes from the curriculum API.
 */
export function Classroom() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const urlTopic = searchParams.get("topic");
  const urlLesson = searchParams.get("lesson");

  const catalog = useCatalog();
  const identities = useDemoIdentities();

  // Topic: URL → seeded demo topic → first topic in the catalog.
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

  // Lesson: URL (if it belongs to the topic) → first lesson of the topic.
  let lessonId: string | null = null;
  if (topic.status === "success") {
    const lessons = topic.data.lessons;
    lessonId = lessons.some((l) => l.lesson_id === urlLesson) ? urlLesson : (lessons[0]?.lesson_id ?? null);
  }
  const lesson = useLesson(lessonId);

  const studentName =
    identities.status === "success"
      ? (identities.data.students.find((s) => s.user_id === DEMO.studentId)?.display_name ?? DEMO.studentId)
      : null;

  function select(next: { topic: string; lesson?: string | null }) {
    const params = new URLSearchParams({ topic: next.topic });
    if (next.lesson) params.set("lesson", next.lesson);
    router.replace(`/student?${params}`, { scroll: false });
  }

  const returnQuery = topicId
    ? `?${new URLSearchParams(lessonId ? { topic: topicId, lesson: lessonId } : { topic: topicId })}`
    : "";
  const lessonTitle = lesson.status === "success" ? lesson.data.title : null;

  return (
    <div className="student-bleed space-y-6">
      {/* Hero */}
      <section className="relative overflow-hidden rounded-3xl border border-violet-100 bg-gradient-to-br from-violet-50 via-surface to-orange-50 px-6 py-6 sm:px-8 dark:border-violet-950 dark:from-violet-950/40 dark:via-surface dark:to-orange-950/20">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0 max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-wider text-violet-700 dark:text-violet-300">
              {topic.status === "success"
                ? `${topic.data.qualification.name} · ${topic.data.subject.name}`
                : "Your classroom"}
            </p>
            <h1 className="mt-1.5 text-2xl font-semibold tracking-tight sm:text-3xl">
              {topic.status === "success" ? topic.data.name : "Student classroom"}
            </h1>
            <p className="mt-1.5 text-sm text-muted sm:text-[15px]">
              {topic.status === "success"
                ? topic.data.description
                : "Pick a topic, follow the lesson and practise exam-style questions."}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {studentName && (
              <span className="inline-flex items-center gap-2 rounded-full border border-border bg-surface/80 py-1 pl-1 pr-3 text-xs font-medium backdrop-blur">
                <span className="grid size-6 place-items-center rounded-full bg-violet-600 text-[11px] font-semibold text-white dark:bg-violet-500">
                  {studentName.charAt(0)}
                </span>
                {studentName}
              </span>
            )}
            {topicId && (
            <a
              href="#practice"
              className="rounded-full bg-orange-500 px-4 py-2 text-sm font-semibold text-white shadow-sm transition-colors hover:bg-orange-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-orange-400 dark:bg-orange-500 dark:hover:bg-orange-400"
            >
              Practise questions
            </a>
            )}
          </div>
        </div>

        <div className="mt-6 border-t border-violet-100/80 pt-5 dark:border-violet-900/50">
          {catalog.status === "success" && topicId ? (
            <CurriculumPicker
              catalog={catalog.data}
              topicId={topicId}
              onTopicChange={(id) => select({ topic: id })}
            />
          ) : catalog.status === "error" ? (
            <ErrorNotice error={catalog.error} onRetry={catalog.reload} />
          ) : catalog.status === "success" ? (
            <p className="text-sm text-muted">No topics are available in the curriculum yet.</p>
          ) : (
            <LoadingBlock label="Loading curriculum" lines={2} />
          )}
          {topicMissing && (
            <p role="status" className="mt-3 text-xs text-amber-800 dark:text-amber-200">
              The topic in the link wasn&apos;t found, so the default topic is shown instead.
            </p>
          )}
        </div>
      </section>

      {topicId && (
        <div className="grid items-start gap-5 lg:grid-cols-[14rem_minmax(0,1fr)_22rem] xl:grid-cols-[16rem_minmax(0,1fr)_25rem]">
          <aside className="order-3 rounded-2xl border border-border bg-surface p-4 shadow-sm lg:sticky lg:top-4 lg:order-1">
            {topic.status === "success" ? (
              <LessonSidebar
                topic={topic.data}
                lessonId={lessonId}
                onLessonChange={(id) => select({ topic: topicId, lesson: id })}
              />
            ) : topic.status === "error" ? (
              <ErrorNotice error={topic.error} onRetry={topic.reload} compact />
            ) : (
              <LoadingBlock label="Loading lessons" lines={5} />
            )}
          </aside>

          <div className="order-1 min-w-0 lg:order-2">
            {lesson.status === "success" ? (
              <TeachingBoard key={lesson.data.lesson_id} lesson={lesson.data} />
            ) : lesson.status === "error" ? (
              <ErrorNotice error={lesson.error} onRetry={lesson.reload} />
            ) : topic.status === "success" && lessonId === null ? (
              <div className="rounded-2xl border border-dashed border-border bg-surface px-6 py-16 text-center">
                <p className="font-medium">No lessons for this topic yet</p>
                <p className="mt-1 text-sm text-muted">You can still practise its questions below.</p>
              </div>
            ) : topic.status === "error" ? null : (
              <div className="rounded-2xl border border-border bg-surface p-6 shadow-sm">
                <LoadingBlock label="Loading lesson" lines={6} />
              </div>
            )}
          </div>

          <div className="order-2 min-w-0 lg:sticky lg:top-4 lg:order-3">
            <ConversationPanel
              key={`${topicId}:${lessonId ?? ""}`}
              studentId={DEMO.studentId}
              context={{ topic_id: topicId, lesson_id: lessonId }}
              lessonTitle={lessonTitle}
            />
          </div>
        </div>
      )}

      {topicId && (
        <section id="practice" aria-labelledby="practice-title" className="scroll-mt-6 space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-2">
            <div>
              <h2 id="practice-title" className="text-lg font-semibold tracking-tight">
                Practise exam-style questions
              </h2>
              <p className="text-sm text-muted">
                Original questions for this topic. Work through them step by step.
              </p>
            </div>
          </div>
          {questions.status === "success" ? (
            <PracticeList questions={questions.data.questions} returnQuery={returnQuery} />
          ) : questions.status === "error" ? (
            <ErrorNotice error={questions.error} onRetry={questions.reload} />
          ) : (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {[0, 1, 2].map((i) => (
                <div key={i} className="rounded-2xl border border-border bg-surface p-4">
                  <LoadingBlock label="Loading questions" lines={3} />
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
