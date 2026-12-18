"use client";

import { useState } from "react";

import type { AnalysedStep, ConfirmedLine, PaperAnalysis, PaperQuestion } from "@/lib/api/types";

const VERDICTS: Record<AnalysedStep["verdict"], { label: string; icon: string; tone: string }> = {
  correct: {
    label: "Correct",
    icon: "✓",
    tone: "bg-emerald-50 text-emerald-800 ring-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-200 dark:ring-emerald-500/30",
  },
  incorrect: {
    label: "Goes wrong here",
    icon: "✗",
    tone: "bg-red-50 text-red-800 ring-red-200 dark:bg-red-500/10 dark:text-red-200 dark:ring-red-500/30",
  },
  uncertain: {
    label: "Can't confirm",
    icon: "?",
    tone: "bg-amber-50 text-amber-800 ring-amber-200 dark:bg-amber-500/10 dark:text-amber-200 dark:ring-amber-500/30",
  },
  unsupported: {
    label: "Not checked",
    icon: "–",
    tone: "bg-slate-50 text-slate-700 ring-slate-200 dark:bg-slate-500/10 dark:text-slate-200 dark:ring-slate-500/30",
  },
};

export function describeLocation(step: AnalysedStep): string {
  const { line, page, region } = step.location;
  const parts = [`Line ${line}`];
  if (page) parts.push(`page ${page}`);
  if (region) parts.push(`${Math.round(region.top * 100)}% down`);
  return parts.join(" · ");
}

/** Check-my-working controls and the latest result for one question (E03). */
export function AnalysisCard({
  question,
  analysis,
  pending,
  error,
  canCheckTyped,
  onCheckTyped,
  onConfirm,
}: {
  question: PaperQuestion;
  analysis: PaperAnalysis | undefined;
  pending: boolean;
  error: string | undefined;
  canCheckTyped: boolean;
  onCheckTyped: () => void;
  onConfirm: (snapshotId: string, lines: ConfirmedLine[]) => void;
}) {
  const checkable = question.question_id != null;
  return (
    <div className="mt-2 space-y-2" aria-label={`Checking for question ${question.number}`}>
      {checkable ? (
        <button
          type="button"
          onClick={onCheckTyped}
          disabled={pending || !canCheckTyped}
          className="rounded-full border border-brand-400 px-3 py-1 text-xs font-semibold text-brand-700 disabled:opacity-40 dark:text-brand-200"
        >
          {pending ? "Checking…" : "Check my working"}
        </button>
      ) : (
        <p className="text-xs text-muted">Working on this question can&apos;t be checked yet.</p>
      )}
      {error && (
        <p role="alert" className="text-xs text-red-700 dark:text-red-300">
          {error}
        </p>
      )}
      {analysis && <AnalysisResult analysis={analysis} pending={pending} onConfirm={onConfirm} />}
    </div>
  );
}

function AnalysisResult({
  analysis,
  pending,
  onConfirm,
}: {
  analysis: PaperAnalysis;
  pending: boolean;
  onConfirm: (snapshotId: string, lines: ConfirmedLine[]) => void;
}) {
  const from = analysis.source === "typed" ? "Typed working" : "Handwritten working";
  return (
    <div className="rounded-xl border border-border bg-[var(--surface)] p-3 text-sm" role="status">
      <p className="text-[11px] font-bold uppercase tracking-wide text-muted">{from}</p>
      <p className="mt-1 font-medium">{analysis.summary}</p>
      {analysis.status === "analysed" && (
        <ol className="mt-2 space-y-1.5">
          {analysis.steps.map((step) => (
            <StepRow key={step.index} step={step} first={step.index === analysis.first_divergence} />
          ))}
        </ol>
      )}
      {analysis.status === "needs_confirmation" && analysis.snapshot_id && (
        <ConfirmLines
          key={analysis.analysis_id}
          analysis={analysis}
          pending={pending}
          onConfirm={(lines) => onConfirm(analysis.snapshot_id as string, lines)}
        />
      )}
    </div>
  );
}

function StepRow({ step, first }: { step: AnalysedStep; first: boolean }) {
  const verdict = VERDICTS[step.verdict];
  return (
    <li className={`rounded-lg p-2 ${first ? "bg-red-50/60 dark:bg-red-500/5" : ""}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ring-1 ${verdict.tone}`}>
          <span aria-hidden>{verdict.icon}</span> {verdict.label}
        </span>
        <code className="font-mono text-sm">{step.text}</code>
      </div>
      <p className="mt-0.5 text-[11px] text-muted">
        {describeLocation(step)}
        {step.recognition_confidence != null &&
          ` · read with ${Math.round(step.recognition_confidence * 100)}% confidence`}
      </p>
      {step.verdict !== "correct" && step.feedback && <p className="mt-1 text-xs">{step.feedback}</p>}
      {step.misconception && (
        <p className="mt-1 text-xs font-semibold text-red-800 dark:text-red-200">
          Common slip: {step.misconception.label}
        </p>
      )}
    </li>
  );
}

function ConfirmLines({
  analysis,
  pending,
  onConfirm,
}: {
  analysis: PaperAnalysis;
  pending: boolean;
  onConfirm: (lines: ConfirmedLine[]) => void;
}) {
  const [lines, setLines] = useState(() =>
    analysis.recognized_lines.map((line) => ({ ...line, removed: false })),
  );
  const kept = lines.filter((line) => !line.removed && line.text.trim());
  return (
    <form
      className="mt-2 space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        onConfirm(kept.map((line) => ({ text: line.text.trim(), region: line.region ?? null })));
      }}
    >
      <p className="text-xs text-muted">
        This is what I read. Fix anything that&apos;s wrong (lines marked &ldquo;check this&rdquo; are the
        ones I&apos;m unsure of), then check again.
      </p>
      {lines.map((line, i) =>
        line.removed ? null : (
          <div key={line.line} className="flex items-center gap-2">
            <label className="flex-1">
              <span className="sr-only">Line {line.line}</span>
              <input
                value={line.text}
                onChange={(e) =>
                  setLines((prev) => prev.map((l, j) => (j === i ? { ...l, text: e.target.value } : l)))
                }
                maxLength={300}
                className={`w-full rounded-lg border bg-surface px-2 py-1 font-mono text-sm outline-none focus:ring-2 focus:ring-brand-400/30 ${
                  line.needs_confirmation ? "border-amber-400" : "border-border"
                }`}
              />
            </label>
            {line.needs_confirmation && (
              <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-300">check this</span>
            )}
            <button
              type="button"
              aria-label={`Remove line ${line.line}`}
              onClick={() => setLines((prev) => prev.map((l, j) => (j === i ? { ...l, removed: true } : l)))}
              className="text-xs text-muted hover:text-red-700"
            >
              ✕
            </button>
          </div>
        ),
      )}
      <button
        type="submit"
        disabled={pending || kept.length === 0}
        className="rounded-full bg-brand-600 px-3 py-1 text-xs font-semibold text-white disabled:opacity-40"
      >
        {pending ? "Checking…" : "Check these lines"}
      </button>
    </form>
  );
}
