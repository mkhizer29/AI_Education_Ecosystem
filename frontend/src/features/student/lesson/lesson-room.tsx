"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";

import type { Lesson } from "@/lib/api/types";

import { ClassroomView } from "../classroom/classroom";
import { useLesson, useQuestion, useTopic } from "../lib/curriculum";
import { ErrorNotice, LoadingBlock } from "../ui/states";

/**
 * Lesson room (screen 2 of 3): loads one lesson and opens the classroom for it. The classroom
 * (board, tutor, subtitles, question, transcript) fits one viewport on every screen size.
 */
export function LessonRoom({
  lessonId,
  questionId = null,
  resumeSessionId = null,
}: {
  lessonId: string;
  questionId?: string | null;
  /** Open this saved lesson (from "Continue learning"), on any device. */
  resumeSessionId?: string | null;
}) {
  const lesson = useLesson(lessonId);
  const question = useQuestion(questionId);
  const topicId = lesson.status === "success" ? lesson.data.topic_id : null;
  const topic = useTopic(topicId);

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

  return (
    <>
      {questionId && (
        <p role="status" className="mb-2 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface px-4 py-2 text-sm">
          <span>
            Asking about practice question{" "}
            <strong>{question.status === "success" ? question.data.title : questionId}</strong>
          </span>
          <Link href={`/student/practice/${questionId}?topic=${topicId}`} className="ml-auto font-medium text-brand-700 hover:underline dark:text-brand-300">
            Back to the question
          </Link>
        </p>
      )}
      <LessonWorkspace
        key={`${topicId}:${lessonId}:${questionId ?? ""}`}
        lesson={lesson.data}
        questionId={questionId}
        resumeSessionId={resumeSessionId}
        homeHref={`/student?topic=${topicId}`}
        topicName={topic.status === "success" ? topic.data.name : null}
        objectives={topic.status === "success" ? topic.data.objectives.map((o) => o.description) : []}
      />
    </>
  );
}

/** Board, tutor and transcript for one lesson, sharing ONE lesson session. */
export function LessonWorkspace(props: {
  lesson: Lesson;
  questionId?: string | null;
  resumeSessionId?: string | null;
  homeHref?: string;
  topicName?: string | null;
  objectives?: string[];
}) {
  return <ClassroomView {...props} />;
}

/** Route entry: reads `[lessonId]` and an optional `?question=` (from practice) from the URL. */
export function LessonRoute() {
  const { lessonId } = useParams<{ lessonId: string }>();
  const params = useSearchParams();
  const question = params.get("question");
  const session = params.get("session");
  return (
    <LessonRoom
      lessonId={lessonId}
      questionId={question && /^q_[a-z0-9_]+$/.test(question) ? question : null}
      resumeSessionId={session && /^ses_[a-z0-9]+$/.test(session) ? session : null}
    />
  );
}
