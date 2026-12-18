"use client";

import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useState, type ReactNode } from "react";

import { API_BASE_URL } from "@/lib/config";
import type { Paper, PaperQuestion } from "@/lib/api/types";
import { DEMO } from "@/lib/demo";

import { ErrorNotice, LoadingBlock } from "../ui/states";
import { AnalysisCard, HintSettings } from "./analysis-panel";
import { MarkingSummary, QuestionMarkingCard } from "./marking-panel";
import {
  answeredCount,
  describeSaveStatus,
  describeSource,
  MAX_ZOOM,
  MIN_ZOOM,
  questionForMarks,
  questionForPage,
  zoomIn,
  zoomOut,
} from "./paper-state";
import { InkSurface, type Pen } from "./ink-layer";
import { PEN_COLORS, type Layer } from "./ink-model";
import { InkToolbar } from "./ink-toolbar";
import { ModeBar, useCountdown } from "./mode-bar";
import { PdfPage, useContainerWidth, usePdfDocument } from "./pdf-page";
import { StructuredPage } from "./structured-page";
import { usePaperAnalysis, type PaperAnalysisController } from "./use-paper-analysis";
import { usePaperInk } from "./use-paper-ink";
import { usePaperMarking, type PaperMarkingController } from "./use-paper-marking";
import { usePaperSession, type PaperMode, type PaperSessionController } from "./use-paper-session";

export function PaperWorkspaceRoute() {
  const { paperId } = useParams<{ paperId: string }>();
  const search = useSearchParams();
  const mode: PaperMode = search.get("mode") === "exam" ? "exam" : "guided";
  const assignmentId = search.get("assignment");
  return <PaperWorkspace paperId={paperId} studentId={DEMO.studentId} mode={mode} assignmentId={assignmentId} />;
}

/**
 * Past-paper workspace (E01): the paper's pages on the left with page navigation and zoom, and
 * the question map with an answer box for each question on the right. Page, zoom and answers are
 * saved to the student's session, so leaving and coming back resumes exactly where they were.
 */
export function PaperWorkspace({
  paperId,
  studentId,
  mode = "guided",
  assignmentId = null,
}: {
  paperId: string;
  studentId: string;
  mode?: PaperMode;
  /** E07: open the attempt for this teacher assignment. */
  assignmentId?: string | null;
}) {
  const controller = usePaperSession(paperId, studentId, mode, assignmentId);
  const { load } = controller;

  if (load.status === "loading") {
    return (
      <div className="rounded-3xl border border-border bg-surface p-6">
        <LoadingBlock label="Opening paper" lines={6} />
      </div>
    );
  }
  if (load.status === "error") {
    const blocked = load.error.code === "forbidden";
    return (
      <div className="mx-auto max-w-2xl space-y-4">
        {blocked ? (
          <div role="alert" className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-amber-950">
            <p className="font-semibold">This paper isn&apos;t available</p>
            <p className="mt-1 text-sm">
              It hasn&apos;t been published with permission to use it, so it can&apos;t be shown to
              students. Pick another paper from the list.
            </p>
          </div>
        ) : (
          <ErrorNotice error={load.error} onRetry={controller.retryLoad} />
        )}
        <BackLink />
      </div>
    );
  }
  return <ReadyWorkspace paper={load.paper} controller={controller} />;
}

function BackLink() {
  return (
    <Link href="/student/papers" className="inline-flex text-sm font-semibold text-brand-700 hover:underline dark:text-brand-200">
      ← All papers
    </Link>
  );
}

function ReadyWorkspace({ paper, controller }: { paper: Paper; controller: PaperSessionController }) {
  const { page, zoom, status, session } = controller;
  const [focusId, setFocusId] = useState<string | null>(null);
  const focus =
    paper.questions.find((q) => q.paper_question_id === focusId && q.page === page) ??
    questionForPage(paper.questions, page);
  const source = describeSource(paper.source);
  const pageSaved = session?.saved_pages.includes(page) ?? false;

  const select = (q: PaperQuestion) => {
    setFocusId(q.paper_question_id);
    controller.setPage(q.page);
  };

  // Annotation layer (E02)
  const ink = usePaperInk(session?.session_id ?? null, session?.student_id ?? "");
  const [pen, setPen] = useState<Pen>({ tool: "read", color: PEN_COLORS[0] });
  const [hidden, setHidden] = useState<ReadonlySet<Layer>>(new Set());
  const toggleLayer = (layer: Layer) =>
    setHidden((prev) => {
      const next = new Set(prev);
      if (next.has(layer)) next.delete(layer);
      else next.add(layer);
      return next;
    });

  // Step-aware checking (E03)
  const analysis = usePaperAnalysis(session?.session_id ?? null, session?.student_id ?? "");

  // Modes (E05): an exam has no checks or hints until it is submitted; a submitted attempt is
  // read-only, with checking open for review.
  const readOnly = controller.readOnly;
  const feedbackAllowed = readOnly || (session?.settings?.instant_feedback ?? true);
  const hintsAllowed = session?.settings?.hints_allowed ?? true;
  const secondsLeft = useCountdown(session, () => void controller.submit());
  const marking = usePaperMarking(session?.session_id ?? null, session?.student_id ?? "", readOnly);
  const activePen: Pen = readOnly ? { tool: "read", color: pen.color } : pen;

  return (
    <div className="space-y-4">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <BackLink />
          <h1 className="mt-1 truncate font-display text-2xl font-extrabold tracking-tight">
            {paper.title}
          </h1>
          <p className="text-sm text-muted">
            {paper.series} · {paper.question_count} questions · {paper.total_marks} marks
            {paper.duration_minutes ? ` · ${paper.duration_minutes} min` : ""}
          </p>
        </div>
        <div className="flex flex-col items-end gap-1">
          <span
            title={source.detail}
            className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-800 ring-1 ring-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-200 dark:ring-emerald-500/30"
          >
            {source.badge}
          </span>
          <span className="text-xs text-muted">{source.detail}</span>
        </div>
      </header>

      <SaveBanner controller={controller} />
      {session && (
        <ModeBar
          session={session}
          secondsLeft={secondsLeft}
          onSubmit={() => void controller.submit()}
          onSettings={(next) => void controller.updateSettings(next)}
          onRestart={controller.restart}
        />
      )}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
        <section aria-label="Paper pages" className="min-w-0 rounded-3xl border border-border bg-surface">
          <Toolbar paper={paper} controller={controller} pageSaved={pageSaved} />
          {!readOnly && (
          <InkToolbar
            page={page}
            pen={pen}
            onPen={setPen}
            hidden={hidden}
            onToggleLayer={toggleLayer}
            ink={ink}
            question={(marks) => {
              const chosen = paper.questions.find((q) => q.paper_question_id === focusId && q.page === page);
              const box = document.querySelector<HTMLElement>(`[data-ink-page="${page}"]`)?.getBoundingClientRect();
              const height = box && box.width ? (box.height / box.width) * 1000 : 1414;
              return chosen ?? questionForMarks(paper.questions, page, marks.flatMap((m) => m.points), height);
            }}
            onSent={(snapshotId, target) => {
              if (!target || target.question_id == null) return;
              setFocusId(target.paper_question_id);
              void analysis.checkHandwriting(target.paper_question_id, snapshotId);
            }}
            canSend={feedbackAllowed}
          />
          )}
          <PageViewer paper={paper} page={page} zoom={zoom} focus={focus} onSelect={select}>
            {(content) => (
              <InkSurface page={page} ink={ink} pen={activePen} hidden={hidden}>
                {content}
              </InkSurface>
            )}
          </PageViewer>
        </section>

        <QuestionPanel
          paper={paper}
          controller={controller}
          focusId={focus?.paper_question_id ?? null}
          onSelect={select}
          analysis={analysis}
          feedbackAllowed={feedbackAllowed}
          hintsAllowed={hintsAllowed}
          marking={readOnly ? marking : null}
        />
      </div>
      <p className="sr-only" aria-live="polite">
        {describeSaveStatus(status)}
      </p>
    </div>
  );
}

function SaveBanner({ controller }: { controller: PaperSessionController }) {
  const { status } = controller;
  if (status.kind === "conflict") {
    return (
      <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-4 text-amber-950">
        <p className="text-sm">
          <strong>Saved from another tab.</strong> This paper was changed somewhere else, so this
          tab stopped saving to avoid overwriting newer answers.
        </p>
        <button type="button" onClick={() => void controller.reloadLatest()} className="rounded-full bg-amber-900 px-4 py-1.5 text-sm font-semibold text-white">
          Load latest
        </button>
      </div>
    );
  }
  if (status.kind === "error") {
    return (
      <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-200 bg-red-50 p-4 text-red-950">
        <p className="text-sm">
          <strong>Not saved.</strong> {status.message}
        </p>
        <button type="button" onClick={() => void controller.saveNow()} className="rounded-full bg-red-900 px-4 py-1.5 text-sm font-semibold text-white">
          Try again
        </button>
      </div>
    );
  }
  return null;
}

const toolButton =
  "grid h-9 min-w-9 place-items-center rounded-full border border-border bg-[var(--surface)] px-2 text-sm font-semibold transition hover:bg-brand-50 disabled:opacity-40 disabled:hover:bg-transparent dark:hover:bg-white/5";

function Toolbar({
  paper,
  controller,
  pageSaved,
}: {
  paper: Paper;
  controller: PaperSessionController;
  pageSaved: boolean;
}) {
  const { page, zoom, status } = controller;
  const [typed, setTyped] = useState<string | null>(null);

  return (
    <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded-t-3xl border-b border-border bg-surface/95 p-3 backdrop-blur">
      <button type="button" className={toolButton} onClick={() => controller.setPage(page - 1)} disabled={page <= 1} aria-label="Previous page">
        ‹
      </button>
      <label className="flex items-center gap-1.5 text-sm">
        <span className="sr-only">Page number</span>
        <input
          inputMode="numeric"
          value={typed ?? String(page)}
          onChange={(e) => setTyped(e.target.value.replace(/\D/g, ""))}
          onBlur={() => {
            if (typed) controller.setPage(Number(typed));
            setTyped(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
          }}
          className="h-9 w-12 rounded-lg border border-border bg-[var(--surface)] text-center font-semibold"
        />
        <span className="text-muted">of {paper.page_count}</span>
      </label>
      <button type="button" className={toolButton} onClick={() => controller.setPage(page + 1)} disabled={page >= paper.page_count} aria-label="Next page">
        ›
      </button>

      <span className="mx-1 h-6 w-px bg-border" aria-hidden />

      <button type="button" className={toolButton} onClick={() => controller.setZoom(zoomOut(zoom))} disabled={zoom <= MIN_ZOOM} aria-label="Zoom out">
        −
      </button>
      <span className="w-12 text-center text-sm font-semibold tabular-nums" aria-label={`Zoom ${zoom}%`}>
        {zoom}%
      </span>
      <button type="button" className={toolButton} onClick={() => controller.setZoom(zoomIn(zoom))} disabled={zoom >= MAX_ZOOM} aria-label="Zoom in">
        +
      </button>
      <button type="button" className={toolButton} onClick={() => controller.setZoom(100)} disabled={zoom === 100}>
        Fit
      </button>

      <span className="ml-auto flex items-center gap-3">
        <span className="hidden text-xs text-muted sm:inline">{describeSaveStatus(status)}</span>
        <button
          type="button"
          onClick={() => void controller.savePage()}
          disabled={controller.readOnly || status.kind === "saving" || status.kind === "conflict"}
          className="rounded-full bg-brand-gradient px-4 py-1.5 text-sm font-semibold text-white shadow-glow disabled:opacity-50"
        >
          {pageSaved && status.kind === "saved" ? "Page saved ✓" : "Save page"}
        </button>
      </span>
    </div>
  );
}

function PageViewer({
  paper,
  page,
  zoom,
  focus,
  onSelect,
  children,
}: {
  paper: Paper;
  page: number;
  zoom: number;
  focus: PaperQuestion | null;
  onSelect: (q: PaperQuestion) => void;
  children: (content: ReactNode) => ReactNode;
}) {
  const { ref, width } = useContainerWidth<HTMLDivElement>();
  return (
    <div className="max-h-[78vh] overflow-auto bg-neutral-100 p-4 dark:bg-black/20">
      <div ref={ref} className="w-full">
        {paper.format === "pdf" ? (
          <PdfViewer paperId={paper.paper_id} page={page} zoom={zoom} width={width} focus={focus} wrap={children} />
        ) : (
          children(
            <StructuredPage paper={paper} pageNumber={page} zoom={zoom} availableWidth={width} focus={focus} onSelect={onSelect} />,
          )
        )}
      </div>
    </div>
  );
}

function PdfViewer({
  paperId,
  page,
  zoom,
  width,
  focus,
  wrap,
}: {
  paperId: string;
  page: number;
  zoom: number;
  width: number;
  focus: PaperQuestion | null;
  wrap: (content: ReactNode) => ReactNode;
}) {
  const url = `${API_BASE_URL}/api/v1/papers/${paperId}/file`;
  const pdf = usePdfDocument(url);
  if (pdf.status === "loading") return <LoadingBlock label="Loading the PDF" lines={8} />;
  if (pdf.status === "error") {
    return (
      <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-900">
        <p className="font-semibold">The PDF could not be opened.</p>
        <p className="mt-1">{pdf.message}</p>
        <a href={url} target="_blank" rel="noreferrer" className="mt-2 inline-block font-semibold underline">
          Open the PDF in a new tab
        </a>
      </div>
    );
  }
  return wrap(<PdfPage doc={pdf.doc} pageNumber={page} zoom={zoom} availableWidth={width} focus={focus} />);
}

/** E07: an assigned segment shows only its questions. */
function visibleQuestions(paper: Paper, assigned: string[] | undefined): PaperQuestion[] {
  if (!assigned?.length) return paper.questions;
  return paper.questions.filter((q) => assigned.includes(q.paper_question_id));
}

function QuestionPanel({
  paper,
  controller,
  focusId,
  onSelect,
  analysis,
  feedbackAllowed,
  hintsAllowed,
  marking,
}: {
  paper: Paper;
  controller: PaperSessionController;
  focusId: string | null;
  onSelect: (q: PaperQuestion) => void;
  analysis: PaperAnalysisController;
  feedbackAllowed: boolean;
  hintsAllowed: boolean;
  marking: PaperMarkingController | null;
}) {
  const { drafts, page } = controller;
  const assigned = controller.session?.assigned_question_ids ?? [];
  const shown = visibleQuestions(paper, assigned);
  return (
    <aside aria-label="Questions" className="space-y-3 xl:sticky xl:top-4 xl:max-h-[86vh] xl:overflow-auto">
      <div className="rounded-2xl border border-border bg-surface p-4">
        <p className="text-sm font-bold">Questions</p>
        <p className="text-xs text-muted">
          {assigned.length
            ? `Set by your teacher: ${shown.length} of ${paper.question_count} questions · `
            : ""}
          {answeredCount(drafts)} of {shown.length} answered · tap a question to go to its page
        </p>
        {marking && (
          <MarkingSummary
            marking={marking.marking}
            pending={marking.pending}
            error={marking.error}
            onMark={() => void marking.mark()}
          />
        )}
        {analysis.prefs && hintsAllowed && !controller.readOnly && (
          <HintSettings
            muted={analysis.prefs.muted}
            snoozedUntil={analysis.prefs.snoozed_until ?? null}
            onMute={(muted) => void analysis.setMuted(muted)}
            onSnooze={(minutes) => void analysis.snooze(minutes)}
          />
        )}
      </div>
      <ol className="space-y-3">
        {shown.map((q) => {
          const focused = q.paper_question_id === focusId;
          const answered = (drafts[q.paper_question_id] ?? "").trim().length > 0;
          const latestCheck = analysis.latest[q.paper_question_id];
          const marked = marking?.marking?.questions.find((m) => m.paper_question_id === q.paper_question_id);
          return (
            <li
              key={q.paper_question_id}
              className={`rounded-2xl border bg-surface p-4 transition ${
                focused ? "border-brand-400 ring-2 ring-brand-400/40" : "border-border"
              }`}
            >
              <button type="button" onClick={() => onSelect(q)} className="flex w-full items-center justify-between gap-2 text-left" aria-current={focused ? "step" : undefined}>
                <span className="font-semibold">
                  Question {q.number}
                  <span className="ml-2 text-xs font-normal text-muted">
                    {q.marks} {q.marks === 1 ? "mark" : "marks"} · page {q.page}
                    {q.page === page ? " (open)" : ""}
                  </span>
                </span>
                {answered && (
                  <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-emerald-700 dark:bg-emerald-500/10 dark:text-emerald-200">
                    Answered
                  </span>
                )}
              </button>
              <label className="mt-2 block">
                <span className="sr-only">Your answer to question {q.number}</span>
                <textarea
                  value={drafts[q.paper_question_id] ?? ""}
                  onChange={(e) => controller.setAnswer(q.paper_question_id, e.target.value)}
                  readOnly={controller.readOnly}
                  onFocus={() => onSelect(q)}
                  maxLength={5000}
                  rows={focused ? 5 : 2}
                  placeholder="Your working and answer…"
                  className="w-full resize-y rounded-xl border border-border bg-[var(--surface)] p-2.5 text-sm outline-none focus:border-brand-400 focus:ring-2 focus:ring-brand-400/30"
                />
              </label>
              {marked && <QuestionMarkingCard result={marked} />}
              {feedbackAllowed && (
              <AnalysisCard
                question={q}
                analysis={latestCheck}
                pending={analysis.pending === q.paper_question_id}
                error={analysis.errors[q.paper_question_id] || undefined}
                canCheckTyped={answered}
                onCheckTyped={async () => {
                  if (!controller.readOnly) await controller.saveNow();
                  void analysis.checkTyped(q.paper_question_id);
                }}
                onConfirm={(snapshotId, lines) =>
                  void analysis.checkHandwriting(q.paper_question_id, snapshotId, lines)
                }
                hints={latestCheck ? analysis.hintsFor(latestCheck.analysis_id) : []}
                onNextHint={hintsAllowed ? () => latestCheck && void analysis.nextHint(latestCheck) : undefined}
                onExplainDifferently={
                  hintsAllowed ? () => latestCheck && void analysis.explainDifferently(latestCheck) : undefined
                }
              />
              )}
            </li>
          );
        })}
      </ol>
    </aside>
  );
}
