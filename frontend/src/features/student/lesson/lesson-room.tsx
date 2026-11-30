"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import type { CSSProperties } from "react";
import { useMemo, useState } from "react";

import type { Lesson } from "@/lib/api/types";
import { DEMO } from "@/lib/demo";

import { ConversationView } from "../classroom/conversation-panel";
import { TeachingBoard } from "../classroom/teaching-board";
import { useLesson, useQuestion, useTopic } from "../lib/curriculum";
import { useLessonSession } from "../lib/use-lesson-session";
import { buildTimeline } from "../whiteboard/board-model";
import { ErrorNotice, LoadingBlock } from "../ui/states";
import { TutorProgress } from "../classroom/tutor-progress";

type Tab = "board" | "instructor";

/**
 * Lesson room (screen 2 of 3): one lesson, the teaching board and the AI instructor.
 * On wide screens both are side by side; on phones the student switches between them.
 */
export function LessonRoom({ lessonId, questionId = null }: { lessonId: string; questionId?: string | null }) {
  const lesson = useLesson(lessonId);
  const question = useQuestion(questionId);
  const topicId = lesson.status === "success" ? lesson.data.topic_id : null;
  const topic = useTopic(topicId);
  const [tab, setTab] = useState<Tab>("instructor");

  if (lesson.status === "error") {
    return (
      <div className="mx-auto max-w-xl space-y-4">
        <ErrorNotice error={lesson.error} onRetry={lesson.reload} />
        <Link href="/student" className="text-sm font-medium text-brand-700 hover:underline dark:text-brand-300">
          ← Back to all lessons
        </Link>
      </div>
    );
  }
  if (lesson.status !== "success" || topicId === null) {
    return (
      <div className="rounded-3xl border border-border bg-surface p-8">
        <LoadingBlock label="Opening lesson" lines={5} />
      </div>
    );
  }

  const homeHref = `/student?topic=${topicId}`;
  const tabButton = (value: Tab, label: string) => (
    <button
      type="button"
      role="tab"
      aria-selected={tab === value}
      onClick={() => setTab(value)}
      className={`flex-1 border-b-2 px-4 py-2 text-sm font-medium ${
        tab === value ? "border-accent text-foreground" : "border-transparent text-muted"
      }`}
    >
      {label}
    </button>
  );

  return (
    <div className="space-y-5">
      <header className="rise-in flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <Link href={homeHref} className="text-sm font-medium text-muted hover:text-foreground">
            ← All lessons
          </Link>
          <p className="mt-3 text-sm text-muted">
            {topic.status === "success" ? topic.data.name : "Lesson"}
          </p>
          <h1 className="mt-0.5 font-display text-2xl font-semibold sm:text-[30px]">{lesson.data.title}</h1>
        </div>
        {topic.status === "success" && topic.data.objectives.length > 0 && (
          <details className="group max-w-md rounded-lg border border-border bg-surface px-4 py-2.5 text-sm">
            <summary className="flex cursor-pointer list-none items-center gap-2 font-medium">
              What you&apos;ll learn
              <span aria-hidden className="ml-auto text-muted transition-transform group-open:rotate-180">⌄</span>
            </summary>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-muted">
              {topic.data.objectives.map((o) => (
                <li key={o.objective_id}>{o.description}</li>
              ))}
            </ul>
          </details>
        )}
      </header>

      {questionId && (
        <p role="status" className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface px-4 py-2.5 text-sm">
          <span>
            Asking about practice question{" "}
            <strong>{question.status === "success" ? question.data.title : questionId}</strong>
          </span>
          <Link href={`/student/practice/${questionId}?topic=${topicId}`} className="ml-auto font-medium text-brand-700 hover:underline dark:text-brand-300">
            Back to the question
          </Link>
        </p>
      )}

      <div role="tablist" aria-label="Lesson view" className="flex border-b border-border lg:hidden">
        {tabButton("instructor", "Tutor")}
        {tabButton("board", "Board")}
      </div>

      <LessonWorkspace
        key={`${topicId}:${lessonId}:${questionId ?? ""}`}
        lesson={lesson.data}
        questionId={questionId}
        tab={tab}
        onShowBoard={() => setTab("board")}
      />

      <Link
        href={`/student/practice?topic=${topicId}`}
        className="group flex items-center gap-4 rounded-lg border border-border bg-surface px-5 py-4 hover:border-accent"
      >
        <span className="flex-1">
          <span className="block font-semibold">Ready to try it yourself?</span>
          <span className="block text-sm text-muted">Practise exam-style questions on this topic.</span>
        </span>
        <span aria-hidden className="text-muted group-hover:text-accent">→</span>
      </Link>
    </div>
  );
}

/**
 * Board + instructor for one lesson, sharing ONE lesson session: the whiteboard reads the same
 * messages the conversation shows, so new replies, restored sessions and "Start over" all
 * update both. Both stay mounted on phones (only hidden), so switching tabs keeps the
 * conversation, drawings and voice state.
 */
export function LessonWorkspace({
  lesson,
  tab,
  onShowBoard,
  questionId = null,
}: {
  lesson: Lesson;
  tab: Tab;
  onShowBoard: () => void;
  /** Practice question the student asked about (P05 link); sent as LessonContext.question_id. */
  questionId?: string | null;
}) {
  const session = useLessonSession(DEMO.studentId, {
    topic_id: lesson.topic_id,
    lesson_id: lesson.lesson_id,
    question_id: questionId,
  });
  const timeline = useMemo(() => buildTimeline(session.messages), [session.messages]);
  const active = session.state.status === "active";
  const sessionId = active && session.state.status === "active" ? session.state.session.session_id : null;

  return (
    <div className="space-y-4">
    <TutorProgress messages={session.messages} />
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_26rem]">
      <div className={`rise-in min-w-0 ${tab === "board" ? "" : "hidden"} lg:block`} style={{ "--delay": "80ms" } as CSSProperties}>
        <TeachingBoard
          lesson={lesson}
          timeline={timeline}
          studentId={DEMO.studentId}
          sessionId={sessionId}
          sessionActive={active}
          stepNewReplies={session.lastUpdate === "reply"}
        />
      </div>
      <div className={`rise-in min-w-0 lg:sticky lg:top-4 ${tab === "instructor" ? "" : "hidden"} lg:block`} style={{ "--delay": "140ms" } as CSSProperties}>
        <ConversationView session={session} lessonTitle={lesson.title} onShowBoard={onShowBoard} />
      </div>
    </div>
    </div>
  );
}

/** Route entry: reads `[lessonId]` and an optional `?question=` (from practice) from the URL. */
export function LessonRoute() {
  const { lessonId } = useParams<{ lessonId: string }>();
  const question = useSearchParams().get("question");
  return <LessonRoom lessonId={lessonId} questionId={question && /^q_[a-z0-9_]+$/.test(question) ? question : null} />;
}
