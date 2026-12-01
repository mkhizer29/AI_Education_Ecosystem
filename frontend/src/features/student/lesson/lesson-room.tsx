"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import type { CSSProperties } from "react";
import { useMemo, useState } from "react";

import type { Lesson } from "@/lib/api/types";
import { DEMO } from "@/lib/demo";

import { ConversationView, type AvatarState } from "../classroom/conversation-panel";
import { TutorAvatar } from "../classroom/tutor-avatar";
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


      <LessonWorkspace
        key={`${topicId}:${lessonId}:${questionId ?? ""}`}
        lesson={lesson.data}
        questionId={questionId}
        tab={tab}
        onShowBoard={() => setTab("board")}
      />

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
  // While the tutor plays a turn, the board shows only what it has written so far.
  const [reveal, setReveal] = useState<{ messageId: string | null; ids: string[] | null }>({
    messageId: null,
    ids: null,
  });
  const controlledUpTo = useMemo(() => {
    if (!reveal.messageId || reveal.ids === null) return null;
    const own = timeline.filter((op) => op.messageId === reveal.messageId);
    if (own.length === 0) return null;
    const shown = own.filter((op) => reveal.ids!.some((id) => op.key.endsWith(`:${id}`))).length;
    return timeline.length - own.length + shown;
  }, [reveal, timeline]);
  const adaptive = session.messages.some((m) => m.tutor);
  const [avatar, setAvatar] = useState<AvatarState | null>(null);
  const active = session.state.status === "active";
  const sessionId = active && session.state.status === "active" ? session.state.session.session_id : null;

  const latestTurn = [...session.messages].reverse().find((m) => m.role === "instructor")?.tutor;
  const lessonDone = latestTurn?.phase === "completed";
  void tab; // the stacked layout shows the tutor and the board together on every screen size
  const showBoard = () => {
    document.getElementById("lesson-board")?.scrollIntoView({ behavior: "smooth", block: "start" });
    onShowBoard();
  };

  return (
    <div className="space-y-4">
      <TutorProgress messages={session.messages} presenting={avatar?.playing ?? false} />
      <div className="rise-in">
        <ConversationView
          session={session}
          lessonTitle={lesson.title}
          onShowBoard={showBoard}
          onBoardReveal={(messageId, ids) => setReveal({ messageId, ids })}
          layout="stage"
          onAvatar={setAvatar}
        />
      </div>
      <div id="lesson-board" className="rise-in scroll-mt-4" style={{ "--delay": "60ms" } as CSSProperties}>
        <TeachingBoard
          lesson={lesson}
          timeline={timeline}
          studentId={DEMO.studentId}
          sessionId={sessionId}
          sessionActive={active}
          stepNewReplies={session.lastUpdate === "reply" && !adaptive}
          controlledUpTo={controlledUpTo}
          onTakeOver={() => setReveal({ messageId: null, ids: null })}
          presenter={avatar && <TutorAvatar layout="board" {...avatar} />}
        />
      </div>
      <PracticeNext topicId={lesson.topic_id} done={lessonDone} />
    </div>
  );
}

/**
 * Practice comes after understanding: a quiet link during the lesson, a clear next step once
 * the tutor has taken the student through every part.
 */
function PracticeNext({ topicId, done }: { topicId: string; done: boolean }) {
  const href = `/student/practice?topic=${topicId}`;
  if (!done) {
    return (
      <p className="text-sm text-muted">
        Already confident?{" "}
        <Link href={href} className="font-medium text-accent hover:underline">
          Skip to practice questions
        </Link>
      </p>
    );
  }
  return (
    <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-accent bg-surface px-6 py-5">
      <div>
        <h2 className="text-lg font-semibold">You&apos;ve finished the lesson</h2>
        <p className="mt-1 text-[15px] text-muted">
          Now try exam-style questions on your own. Each line you write is checked, and hints are
          there if you need them.
        </p>
      </div>
      <Link
        href={href}
        className="inline-flex items-center gap-2 rounded-lg bg-accent px-5 py-3 text-sm font-semibold text-white hover:bg-brand-700 dark:text-[#151412]"
      >
        Start practice questions <span aria-hidden>→</span>
      </Link>
    </section>
  );
}

/** Route entry: reads `[lessonId]` and an optional `?question=` (from practice) from the URL. */
export function LessonRoute() {
  const { lessonId } = useParams<{ lessonId: string }>();
  const question = useSearchParams().get("question");
  return <LessonRoom lessonId={lessonId} questionId={question && /^q_[a-z0-9_]+$/.test(question) ? question : null} />;
}
