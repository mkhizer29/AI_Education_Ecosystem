"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useState } from "react";

import type { Attempt, Question } from "@/lib/api/types";
import { DEMO } from "@/lib/demo";

import { useQuestion, useTopic } from "../lib/curriculum";
import { MathExpr } from "../ui/math";
import { ErrorNotice, LoadingBlock } from "../ui/states";
import { Sticker } from "../ui/stickers";
import { AnnotationLayer } from "../whiteboard/annotation-layer";
import { HIGHLIGHTER_COLORS, PEN_COLORS, type Tool } from "../whiteboard/annotations";
import { BoardToolbar } from "../whiteboard/board-toolbar";
import type { AnnotationsApi } from "../whiteboard/use-annotations";
import { groupSteps, HintPanel, StepCard, StepComposer } from "./practice-parts";
import { usePracticeAnnotations, type SaveStatus } from "./use-practice-annotations";
import { usePracticeAttempt, type PracticeAttemptApi } from "./use-practice-attempt";

const TOPIC_PATTERN = /^topic_[a-z0-9_]+$/;
const ASSIGNMENT_PATTERN = /^asg_[a-z0-9_]+$/;

/**
 * Exam-style practice workspace (P05). The question comes from the curriculum API
 * (student-safe — no answers); checking, hints, attempts and saved annotations come from
 * Kabeer's practice engine (P13–P15). Nothing is checked or invented in the browser.
 */
export function PracticeEntry({
  questionId,
  topicParam = null,
  assignmentId = null,
}: {
  questionId: string;
  topicParam?: string | null;
  assignmentId?: string | null;
}) {
  const question = useQuestion(questionId);
  const topicId = question.status === "success" ? question.data.topic_id : topicParam;
  const backHref = topicId ? `/student/practice?topic=${topicId}` : "/student/practice";
  const practice = usePracticeAttempt({ studentId: DEMO.studentId, questionId, assignmentId });

  return (
    <div className="space-y-5">
      <Link href={backHref} className="inline-flex items-center gap-1.5 text-sm font-medium text-muted hover:text-foreground">
        ← All questions
      </Link>

      {question.status === "error" ? (
        <ErrorNotice error={question.error} onRetry={question.reload} />
      ) : question.status !== "success" ? (
        <div className="rounded-3xl border border-border bg-surface p-6">
          <LoadingBlock label="Loading question" lines={4} />
        </div>
      ) : practice.state.status === "ready" ? (
        <Workspace question={question.data} practice={practice} attempt={practice.state.attempt} backHref={backHref} assignmentId={assignmentId} />
      ) : (
        <>
          <QuestionCard question={question.data} />
          <StartPanel practice={practice} />
        </>
      )}
    </div>
  );
}

function QuestionCard({ question, children }: { question: Question; children?: React.ReactNode }) {
  return (
    <article aria-labelledby="question-title" className="overflow-hidden rounded-3xl border border-border bg-surface paper">
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border bg-gradient-to-r from-yellow-50 to-teal-50 px-6 py-5 dark:from-yellow-950/30 dark:to-teal-950/30">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-yellow-800 dark:text-yellow-200">Exam-style practice</p>
          <h1 id="question-title" className="mt-1 text-xl font-semibold tracking-tight">
            {question.title}
          </h1>
          <p className="mt-1 text-xs text-muted">
            <span className="capitalize">{question.difficulty}</span> · {question.marks} mark{question.marks === 1 ? "" : "s"} · Solve for{" "}
            {question.answer_variables.join(", ")}
          </p>
        </div>
        {children}
      </header>
      <QuestionBody question={question} />
    </article>
  );
}

function QuestionBody({ question }: { question: Question }) {
  return (
    <div className="space-y-4 px-6 py-6">
      <p className="text-[15px]">{question.prompt}</p>
      {question.prompt_latex && (
        <div className="rounded-xl bg-background px-4 py-3 text-lg">
          <MathExpr latex={question.prompt_latex} display className="!my-0" />
        </div>
      )}
      <p className="text-xs text-muted">
        Source: {question.source.attribution}
        {question.source.kind === "original" ? " (original question)" : ""}
      </p>
    </div>
  );
}

function StartPanel({ practice }: { practice: PracticeAttemptApi }) {
  const s = practice.state;
  return (
    <section className="flex flex-wrap items-center gap-5 rounded-3xl border border-border bg-surface p-6 paper">
      <Sticker kind="pencil" size={56} tilt={-6} float={false} />
      <div className="min-w-0 flex-1">
        {s.status === "loading" ? (
          <LoadingBlock label="Looking for your saved work" lines={2} />
        ) : s.status === "failed" ? (
          <ErrorNotice error={s.error} onRetry={() => void practice.start()} />
        ) : (
          <>
            <h2 className="font-semibold">Ready to work it out?</h2>
            <p className="mt-1 text-sm text-muted">
              Write your working one step at a time. Each step is checked, and hints are there if you
              get stuck. Your progress is saved so you can come back later.
            </p>
          </>
        )}
      </div>
      {(s.status === "none" || s.status === "starting") && (
        <button
          type="button"
          onClick={() => void practice.start()}
          disabled={s.status === "starting"}
          className="rounded-xl bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60 dark:bg-teal-400 dark:text-teal-950"
        >
          {s.status === "starting" ? "Starting…" : "Start practising"}
        </button>
      )}
    </section>
  );
}

function Workspace({
  question,
  practice,
  attempt,
  backHref,
  assignmentId,
}: {
  question: Question;
  practice: PracticeAttemptApi;
  attempt: Attempt;
  backHref: string;
  assignmentId: string | null;
}) {
  const completed = attempt.status !== "in_progress";
  const notes = usePracticeAnnotations({ attempt, save: practice.saveAnnotations, readOnly: completed });
  const groups = groupSteps(attempt.steps);
  const nextIndex = groups.length === 0 ? 0 : groups[groups.length - 1].index + 1;
  const last = groups.at(-1);
  const autoRetry = !!last?.latest.result && ["incorrect", "unsupported"].includes(last.latest.result.verdict);
  const [target, setTarget] = useState<number | "next" | null>(null);
  const stepIndex = target === "next" ? nextIndex : target ?? (autoRetry ? last!.index : nextIndex);
  const retrying = stepIndex < nextIndex;
  const finalReached = attempt.steps.some((s) => s.result?.is_final_answer);
  const stepNumber = (id: string) => {
    const s = attempt.steps.find((x) => x.step_id === id);
    return s ? s.step_index + 1 : null;
  };
  const topic = useTopic(question.topic_id);
  const lessonId = topic.status === "success" ? topic.data.lessons[0]?.lesson_id : undefined;

  return (
    <div className="space-y-5">
      <AnnotatedQuestion question={question} annotations={notes.question} readOnly={completed} />

      {completed && <CompletionSummary attempt={attempt} finalReached={finalReached} onAgain={() => void practice.startNew()} backHref={backHref} />}

      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-4">
          <section aria-labelledby="working-title" className="space-y-3 rounded-3xl border border-border bg-surface p-5 paper">
            <h2 id="working-title" className="font-semibold">
              Your working
            </h2>
            {groups.length === 0 && <p className="text-sm text-muted">No steps yet. Start with your first line of working below.</p>}
            {groups.length > 0 && (
              <ol className="space-y-3">
                {groups.map((g) => (
                  <StepCard
                    key={g.index}
                    index={g.index}
                    latest={g.latest}
                    earlier={g.earlier}
                    readOnly={completed}
                    busy={practice.busy !== null}
                    onHint={(id) => void practice.requestHint(id)}
                    onCorrect={(i) => setTarget(i)}
                  />
                ))}
              </ol>
            )}
            {finalReached && !completed && (
              <p role="status" className="rounded-xl bg-yellow-100 px-3 py-2 text-sm font-medium text-yellow-900 dark:bg-yellow-500/15 dark:text-yellow-100">
                ★ That&apos;s the final answer. Press <strong>Finish attempt</strong> when you&apos;re happy with your working.
              </p>
            )}
            {!completed && (
              <StepComposer
                key={`${attempt.attempt_id}:${stepIndex}`}
                stepIndex={stepIndex}
                retrying={retrying}
                onAddNew={() => setTarget("next")}
                busy={practice.busy === "step"}
                error={practice.stepError}
                onSubmit={async (expression) => {
                  const result = await practice.submitStep(stepIndex, expression);
                  if (result) setTarget(null);
                  return result !== null;
                }}
              />
            )}
          </section>
          <RoughBoard annotations={notes.whiteboard} readOnly={completed} />
        </div>

        <div className="space-y-4 lg:sticky lg:top-4">
          <ProgressPanel
            attempt={attempt}
            completed={completed}
            finalReached={finalReached}
            saveStatus={notes.status}
            onRetrySave={notes.retry}
            practice={practice}
            tutorHref={lessonId ? `/student/lesson/${lessonId}?question=${question.question_id}` : null}
            assignmentId={assignmentId}
          />
          <HintPanel
            hints={attempt.hints}
            stepNumber={stepNumber}
            readOnly={completed}
            busy={practice.busy === "hint"}
            error={practice.hintError}
            onRequest={() => void practice.requestHint(null)}
          />
        </div>
      </div>
    </div>
  );
}

function useToolState() {
  const [tool, setTool] = useState<Tool>("read");
  const [pen, setPen] = useState<string>(PEN_COLORS[0]);
  const [marker, setMarker] = useState<string>(HIGHLIGHTER_COLORS[0]);
  return { tool, setTool, color: tool === "highlighter" ? marker : pen, setColor: tool === "highlighter" ? setMarker : setPen };
}

function AnnotatedQuestion({ question, annotations, readOnly }: { question: Question; annotations: AnnotationsApi; readOnly: boolean }) {
  const t = useToolState();
  const tool = readOnly ? "read" : t.tool;
  return (
    <article aria-labelledby="question-title" className="overflow-hidden rounded-3xl border border-border bg-surface paper">
      <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border bg-gradient-to-r from-yellow-50 to-teal-50 px-6 py-5 dark:from-yellow-950/30 dark:to-teal-950/30">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-yellow-800 dark:text-yellow-200">Exam-style practice</p>
          <h1 id="question-title" className="mt-1 text-xl font-semibold tracking-tight">
            {question.title}
          </h1>
          <p className="mt-1 text-xs text-muted">
            <span className="capitalize">{question.difficulty}</span> · {question.marks} mark{question.marks === 1 ? "" : "s"} · Solve for{" "}
            {question.answer_variables.join(", ")}
          </p>
        </div>
        {!readOnly && (
          <BoardToolbar
            tool={t.tool}
            onToolChange={t.setTool}
            color={t.color}
            onColorChange={t.setColor}
            canUndo={annotations.canUndo}
            onUndo={annotations.undo}
            hasMarks={annotations.strokes.length > 0}
            onClear={annotations.clear}
          />
        )}
      </header>
      <AnnotationLayer annotations={annotations} tool={tool} color={t.color} label="Question notes">
        <QuestionBody question={question} />
      </AnnotationLayer>
    </article>
  );
}

function RoughBoard({ annotations, readOnly }: { annotations: AnnotationsApi; readOnly: boolean }) {
  const t = useToolState();
  const tool = readOnly ? "read" : t.tool;
  return (
    <section aria-labelledby="rough-title" className="overflow-hidden rounded-3xl border border-border bg-surface paper">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3">
        <div>
          <h2 id="rough-title" className="font-semibold">
            Rough working
          </h2>
          <p className="text-xs text-muted">Sketch freely here — it&apos;s saved with your attempt but not checked.</p>
        </div>
        {!readOnly && (
          <BoardToolbar
            tool={t.tool}
            onToolChange={t.setTool}
            color={t.color}
            onColorChange={t.setColor}
            canUndo={annotations.canUndo}
            onUndo={annotations.undo}
            hasMarks={annotations.strokes.length > 0}
            onClear={annotations.clear}
          />
        )}
      </header>
      <div className="board-surface">
        <AnnotationLayer annotations={annotations} tool={tool} color={t.color} label="Rough working">
          <div className="h-64" />
        </AnnotationLayer>
      </div>
    </section>
  );
}

const SAVE_TEXT: Record<SaveStatus, string> = {
  saved: "All changes saved",
  pending: "Unsaved changes…",
  saving: "Saving…",
  error: "Drawing not saved",
};

function ProgressPanel({
  attempt,
  completed,
  finalReached,
  saveStatus,
  onRetrySave,
  practice,
  tutorHref,
  assignmentId,
}: {
  attempt: Attempt;
  completed: boolean;
  finalReached: boolean;
  saveStatus: SaveStatus;
  onRetrySave: () => void;
  practice: PracticeAttemptApi;
  tutorHref: string | null;
  assignmentId: string | null;
}) {
  const [confirming, setConfirming] = useState(false);
  const checked = attempt.steps.filter((s) => s.result).length;
  return (
    <section aria-label="Attempt progress" className="space-y-3 rounded-3xl border border-border bg-surface p-5 paper">
      <div className="flex items-center justify-between gap-2">
        <span
          className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
            completed ? "bg-teal-700 text-white dark:bg-teal-400 dark:text-teal-950" : "bg-yellow-100 text-yellow-900 dark:bg-yellow-500/15 dark:text-yellow-100"
          }`}
        >
          {completed ? "Completed" : "In progress"}
        </span>
        <span className="text-xs text-muted">
          {checked} step{checked === 1 ? "" : "s"} checked
        </span>
      </div>
      {assignmentId && <p className="text-xs text-muted">Set by your teacher as revision.</p>}
      <p role="status" className={`flex items-center justify-between gap-2 text-xs ${saveStatus === "error" ? "font-medium text-rose-700 dark:text-rose-300" : "text-muted"}`}>
        <span>
          {saveStatus === "error" ? "⚠ " : saveStatus === "saved" ? "✓ " : ""}
          {SAVE_TEXT[saveStatus]}
        </span>
        {saveStatus === "error" && (
          <button type="button" onClick={onRetrySave} className="font-semibold underline">
            Retry
          </button>
        )}
      </p>
      {!completed && (
        <>
          {practice.completeError && <ErrorNotice error={practice.completeError} compact />}
          <button
            type="button"
            disabled={practice.busy !== null}
            onClick={() => {
              if (!finalReached && !confirming) {
                setConfirming(true);
                return;
              }
              setConfirming(false);
              void practice.complete();
            }}
            className={`w-full rounded-xl px-4 py-2 text-sm font-semibold disabled:opacity-50 ${
              finalReached ? "bg-teal-700 text-white hover:bg-teal-800 dark:bg-teal-400 dark:text-teal-950" : "border border-border hover:bg-border/40"
            }`}
          >
            {practice.busy === "complete" ? "Finishing…" : confirming ? "Finish anyway?" : "Finish attempt"}
          </button>
          {confirming && <p className="text-xs text-muted">You haven&apos;t reached the final answer yet. Press again to finish anyway.</p>}
        </>
      )}
      {tutorHref && (
        <Link href={tutorHref} className="block rounded-xl border border-border px-4 py-2 text-center text-sm font-medium hover:border-teal-400">
          Ask the AI tutor about this question
        </Link>
      )}
    </section>
  );
}

function CompletionSummary({
  attempt,
  finalReached,
  onAgain,
  backHref,
}: {
  attempt: Attempt;
  finalReached: boolean;
  onAgain: () => void;
  backHref: string;
}) {
  const correct = attempt.steps.filter((s) => s.result?.verdict === "correct").length;
  const corrected = attempt.steps.length - new Set(attempt.steps.map((s) => s.step_index)).size;
  return (
    <section role="status" aria-label="Attempt summary" className="rise-in flex flex-wrap items-center gap-5 rounded-3xl bg-[#0f3b38] p-6 text-teal-50">
      <Sticker kind={finalReached ? "star" : "check"} size={60} tilt={-8} float={false} />
      <div className="min-w-0 flex-1">
        <h2 className="text-lg font-semibold">{finalReached ? "Question complete — well done!" : "Attempt finished"}</h2>
        <p className="mt-1 text-sm text-teal-50/80">
          {correct} correct step{correct === 1 ? "" : "s"} · {corrected} correction{corrected === 1 ? "" : "s"} · {attempt.hints.length} hint
          {attempt.hints.length === 1 ? "" : "s"} used
          {finalReached ? " · final answer reached" : " · final answer not reached yet"}
        </p>
        {attempt.completed_at && <p className="mt-1 text-xs text-teal-50/60">Finished {new Date(attempt.completed_at).toLocaleString()}</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={onAgain} className="rounded-xl bg-yellow-300 px-4 py-2 text-sm font-semibold text-teal-950 hover:bg-yellow-200">
          Practise again
        </button>
        <Link href={backHref} className="rounded-xl border border-white/30 px-4 py-2 text-sm font-semibold hover:bg-white/10">
          Other questions
        </Link>
      </div>
    </section>
  );
}

/** Route entry: reads `[questionId]`, and `topic` / `assignment` from the URL. */
export function PracticeEntryRoute() {
  const { questionId } = useParams<{ questionId: string }>();
  const searchParams = useSearchParams();
  const topic = searchParams.get("topic");
  const assignment = searchParams.get("assignment");
  return (
    <PracticeEntry
      questionId={questionId}
      topicParam={topic && TOPIC_PATTERN.test(topic) ? topic : null}
      assignmentId={assignment && ASSIGNMENT_PATTERN.test(assignment) ? assignment : null}
    />
  );
}
