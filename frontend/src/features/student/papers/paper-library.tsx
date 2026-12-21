"use client";

import Link from "next/link";

import { api, unwrap } from "@/lib/api/client";
import type { PaperAssignment, PaperSummary, RevisionAssignment } from "@/lib/api/types";
import { DEMO } from "@/lib/demo";

import { useApiQuery } from "../lib/use-api-query";
import { ErrorNotice, LoadingBlock } from "../ui/states";
import { describeSource } from "./paper-state";

/** Past papers (E01): every published paper, with the student's saved progress on each. */
export function PaperLibrary({ studentId = DEMO.studentId }: { studentId?: string }) {
  const papers = useApiQuery(`papers:${studentId}`, () =>
    unwrap(api.GET("/api/v1/papers", { params: { query: { student_id: studentId } } })),
  );
  // E07: papers a teacher set. Optional: the library works without it.
  const assigned = useApiQuery(`paper-assignments:${studentId}`, () =>
    unwrap(api.GET("/api/v1/paper-assignments", { params: { query: { student_id: studentId } } })),
  );
  const assignments = assigned.status === "success" ? (assigned.data.assignments ?? []) : [];
  // Revision practice a teacher set (E07 sets it from a paper review; P15 stores it).
  const revision = useApiQuery(`revision:${studentId}`, () =>
    unwrap(api.GET("/api/v1/assignments", { params: { query: { student_id: studentId } } })),
  );
  const practice =
    revision.status === "success"
      ? (revision.data.assignments ?? []).filter((r) => r.target.type === "practice" && r.status !== "completed")
      : [];

  return (
    <div className="space-y-6">
      <section className="paper rise-in relative overflow-hidden rounded-[28px] border border-border bg-[var(--surface)] px-6 py-9 sm:px-10">
        <div aria-hidden className="aurora-light pointer-events-none absolute inset-0" />
        <div className="relative max-w-xl">
          <p className="inline-flex rounded-full bg-brand-50 px-3 py-1 text-[11px] font-bold tracking-wider text-brand-700 uppercase ring-1 ring-brand-100 dark:bg-brand-500/15 dark:text-brand-200 dark:ring-brand-500/25">
            Past-paper studio
          </p>
          <h1 className="mt-3 font-display text-3xl font-extrabold tracking-tight sm:text-4xl">
            Work through a <span className="text-gradient">whole paper</span>
          </h1>
          <p className="mt-2 text-[15px] text-muted">
            Open a paper, move between its questions and write your answers. Everything is saved,
            so you can stop and pick up later on the same page.
          </p>
        </div>
      </section>

      {assignments.length + practice.length > 0 && (
        <section aria-labelledby="from-teacher" className="space-y-3">
          <h2 id="from-teacher" className="text-lg font-bold">
            From your teacher
          </h2>
          <ul className="grid gap-3 sm:grid-cols-2">
            {assignments.map((a) => (
              <AssignmentCard key={a.assignment_id} assignment={a} />
            ))}
            {practice.map((r) => (
              <RevisionCard key={r.assignment_id} revision={r} />
            ))}
          </ul>
        </section>
      )}

      {papers.status === "success" ? (
        papers.data.papers.length ? (
          <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {papers.data.papers.map((paper) => (
              <PaperCard key={paper.paper_id} paper={paper} />
            ))}
          </ul>
        ) : (
          <p className="rounded-2xl border border-border bg-surface p-6 text-sm text-muted">
            No papers have been published yet.
          </p>
        )
      ) : papers.status === "error" ? (
        <ErrorNotice error={papers.error} onRetry={papers.reload} />
      ) : (
        <div className="rounded-3xl border border-border bg-surface p-6">
          <LoadingBlock label="Loading papers" lines={4} />
        </div>
      )}
    </div>
  );
}

const ASSIGNMENT_STATUS: Record<PaperAssignment["status"], string> = {
  assigned: "To do",
  in_progress: "In progress",
  submitted: "Handed in",
};

function AssignmentCard({ assignment: a }: { assignment: PaperAssignment }) {
  const questions = a.whole_paper ? "Whole paper" : `Questions ${a.question_numbers.join(", ")}`;
  return (
    <li className="flex flex-col rounded-3xl border border-brand-300 bg-surface p-5 shadow-soft">
      <div className="flex items-start justify-between gap-2">
        <span className="text-xs font-semibold text-brand-700 uppercase dark:text-brand-200">
          {a.mode === "exam" ? "Timed exam" : "Guided practice"}
        </span>
        <span className="rounded-full bg-[var(--surface)] px-2.5 py-0.5 text-[11px] font-bold ring-1 ring-border">
          {ASSIGNMENT_STATUS[a.status]}
        </span>
      </div>
      <h3 className="mt-2 font-bold">
        {a.paper_title} <span className="font-normal text-muted">· {a.paper_series}</span>
      </h3>
      <p className="text-sm">{questions}</p>
      {a.due_at && <p className="text-xs text-muted">Due {new Date(a.due_at).toLocaleString()}</p>}
      {a.note && <p className="mt-2 rounded-xl bg-[var(--surface)] p-2 text-sm text-muted">“{a.note}”</p>}
      <div className="mt-auto flex items-center justify-between gap-2 pt-3">
        <span className="text-xs text-muted">
          {a.score ? `Score ${a.score.awarded} / ${a.score.marked}` : ""}
        </span>
        <Link
          href={`/student/papers/${a.paper_id}?assignment=${a.assignment_id}`}
          className="rounded-full bg-brand-gradient px-4 py-1.5 text-sm font-semibold text-white shadow-glow"
        >
          {a.status === "assigned" ? "Start" : a.status === "in_progress" ? "Continue" : "Review"}
        </Link>
      </div>
    </li>
  );
}

function RevisionCard({ revision: r }: { revision: RevisionAssignment }) {
  const questions = r.target.question_ids ?? [];
  return (
    <li className="flex flex-col rounded-3xl border border-amber-300 bg-surface p-5 shadow-soft">
      <span className="text-xs font-semibold text-amber-700 uppercase dark:text-amber-300">Revision practice</span>
      <h3 className="mt-2 font-bold">
        {questions.length} practice {questions.length === 1 ? "question" : "questions"}
      </h3>
      {r.note && <p className="mt-2 rounded-xl bg-[var(--surface)] p-2 text-sm text-muted">“{r.note}”</p>}
      <div className="mt-auto flex flex-wrap gap-2 pt-3">
        {questions.map((id, i) => (
          <Link
            key={id}
            href={`/student/practice/${id}?assignment=${r.assignment_id}`}
            className="rounded-full border border-amber-400 px-3 py-1 text-sm font-semibold"
          >
            Question {i + 1}
          </Link>
        ))}
      </div>
    </li>
  );
}

function PaperCard({ paper }: { paper: PaperSummary }) {
  const source = describeSource(paper.source);
  const progress = paper.progress;
  return (
    <li className="flex flex-col rounded-3xl border border-border bg-surface p-5 shadow-soft">
      <div className="flex items-start justify-between gap-2">
        <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[11px] font-bold text-emerald-800 ring-1 ring-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-200 dark:ring-emerald-500/30">
          {source.badge}
        </span>
        <span className="text-xs font-semibold text-muted uppercase">{paper.format === "pdf" ? "PDF" : "Exam-style"}</span>
      </div>
      <h2 className="mt-3 text-lg font-bold">{paper.title}</h2>
      <p className="text-sm text-muted">{paper.series}</p>
      <p className="mt-3 text-sm">
        {paper.question_count} questions · {paper.total_marks} marks · {paper.page_count}{" "}
        {paper.page_count === 1 ? "page" : "pages"}
        {paper.duration_minutes ? ` · ${paper.duration_minutes} min` : ""}
      </p>
      <p className="mt-1 text-xs text-muted">{source.detail}</p>
      <div className="mt-auto flex items-center justify-between gap-2 pt-4">
        <span className="text-xs text-muted">
          {progress
            ? `${progress.mode === "exam" ? "Exam" : "Practice"}${progress.status === "submitted" ? " submitted" : ""} · ${progress.answered_count} of ${paper.question_count} answered`
            : "Not started"}
        </span>
        <span className="flex flex-wrap justify-end gap-2">
          {paper.duration_minutes ? (
            <Link
              href={`/student/papers/${paper.paper_id}?mode=exam`}
              className="rounded-full border border-brand-400 px-3 py-1.5 text-sm font-semibold text-brand-700 dark:text-brand-200"
            >
              {progress?.mode === "exam" && progress.status === "in_progress" ? "Resume exam" : "Timed exam"}
            </Link>
          ) : null}
          <Link
            href={`/student/papers/${paper.paper_id}`}
            className="rounded-full bg-brand-gradient px-4 py-1.5 text-sm font-semibold text-white shadow-glow"
          >
            {progress?.mode === "guided" && progress.status === "in_progress" ? "Continue" : "Practise"}
          </Link>
        </span>
      </div>
    </li>
  );
}
