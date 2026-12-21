"use client";

import { CircleHelp, Info, ListTodo, LoaderCircle, Pencil, RefreshCw, ShieldCheck, Target, TriangleAlert } from "lucide-react";
import { type ReactNode, useState } from "react";

import type { EvidenceRef, LessonCoverageReport, RecordingLessonPlan, ObjectiveCoverage, Recording } from "@/lib/api/types";
import { ApiNotice } from "../components/api-notice";
import { Button } from "../components/button";
import { EmptyState } from "../components/empty-state";
import { EvidenceChip } from "../components/evidence-chip";
import { SkeletonRows } from "../components/skeleton";
import { formatDateTime } from "../lib/format";
import { generateCoverage } from "../lib/teacher-api";
import { useTeacherWorkspace } from "../lib/teacher-context";
import { useApiMutation } from "../lib/use-api-mutation";
import {
  coverageStage,
  EVENT_GROUPS,
  LIMIT_LABEL,
  planSourceText,
  STATUS_VIEW,
  statusCounts,
} from "./coverage-state";
import { generateFailureHint } from "./feedback-state";
import { NotReady } from "./not-ready";
import { PlanEditor } from "./plan-editor";
import { useCoverage } from "./use-coverage";

const TONE = {
  success: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  info: "bg-sky-50 text-sky-800 ring-sky-200",
  neutral: "bg-brand-50 text-brand-800 ring-brand-200",
  warning: "bg-amber-50 text-amber-900 ring-amber-300",
  unknown: "bg-white text-ink-muted ring-line border-dashed",
} as const;

function StatusBadge({ status, count }: { status: ObjectiveCoverage["status"]; count?: number }) {
  const view = STATUS_VIEW[status];
  return (
    <span
      title={view.help}
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${TONE[view.tone]}`}
    >
      {status === "possible_gap" && <TriangleAlert className="size-3.5" aria-hidden />}
      {status === "insufficient_evidence" && <CircleHelp className="size-3.5" aria-hidden />}
      {count !== undefined && <span className="tabular-nums">{count}</span>}
      {view.label}
    </span>
  );
}

export function CoveragePanel({
  recording,
  onJump,
  onProcessStarted,
}: {
  recording: Recording;
  onJump: (evidence: EvidenceRef) => void;
  onProcessStarted: (recording: Recording) => void;
}) {
  const { teacherId } = useTeacherWorkspace();
  const { read, update, reload } = useCoverage(recording.recording_id, teacherId, recording.status === "ready");
  const generate = useApiMutation(generateCoverage);
  const [editing, setEditing] = useState(false);
  const state = coverageStage(recording.status, read);

  async function onGenerate() {
    const result = await generate.run(recording.recording_id, teacherId);
    if (result.status === "success") update(result.data);
    else if (result.status === "error" && result.problem.reason === "already_generating") void reload();
  }

  if (state.stage === "processing_required") {
    return <NotReady recording={recording} what="lesson coverage" onStarted={onProcessStarted} />;
  }
  if (state.stage === "loading") return <SkeletonRows label="Loading lesson coverage" />;
  if (state.stage === "error") {
    return <ApiNotice problem={state.problem} subject="Lesson coverage" onRetry={() => void reload()} />;
  }

  const plan = read.status === "success" ? read.data.plan : null;
  const problem = generate.state.status === "error" ? generate.state.problem : null;
  const starting = generate.state.status === "pending";
  const report = state.stage === "not_generated" ? null : state.report;
  const busy = state.stage === "generating" || starting;

  return (
    <div className="space-y-7" data-testid={`coverage-${state.stage}`}>
      {plan &&
        (editing ? (
          <PlanEditor
            plan={plan}
            topicId={recording.topic_id ?? null}
            onCancel={() => setEditing(false)}
            onSaved={() => {
              setEditing(false);
              void reload();
            }}
          />
        ) : (
          <PlanCard plan={plan} disabled={busy} onEdit={() => setEditing(true)} />
        ))}

      {busy && (
        <p role="status" className="flex items-center gap-3 rounded-2xl bg-brand-50 p-4 text-sm text-ink-muted">
          <LoaderCircle className="size-5 shrink-0 text-brand-600 motion-safe:animate-spin" aria-hidden />
          Finding teaching moments and checking each one against the transcript. Usually under a minute; long lessons take a
          few minutes on the free AI tier. You can leave this page.
        </p>
      )}
      {problem && problem.reason !== "already_generating" && !busy && (
        <ApiNotice problem={{ ...problem, message: generateFailureHint(problem) }} subject="Comparing the lesson" compact />
      )}
      {state.stage === "failed" && !busy && (
        <div role="alert" className="flex gap-3 rounded-2xl border border-rose-200 bg-rose-50/70 p-4 text-sm">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-rose-700" aria-hidden />
          <div>
            <p className="font-semibold text-ink">The comparison wasn&apos;t finished</p>
            <p className="mt-0.5 text-ink-muted">{state.message}</p>
            {report && <p className="mt-0.5 text-ink-muted">The earlier report is still shown below.</p>}
          </div>
        </div>
      )}
      {state.stage === "ready" && state.stale && !busy && (
        <p role="note" className="flex gap-2 rounded-2xl border border-amber-200 bg-amber-50/70 p-3 text-[13px] text-ink-muted">
          <Info className="mt-0.5 size-4 shrink-0 text-amber-700" aria-hidden />
          Your plan or the translated transcript changed after this report was made.
        </p>
      )}

      {!report && !busy && state.stage !== "failed" && (
        <EmptyState
          icon={<Target className="size-5" aria-hidden />}
          title="Compare your plan with the lesson"
          description="See which planned objectives appear in the transcript, with the exact moments, and where evidence is missing. No scores or ratings."
        />
      )}
      {!busy && (state.stage !== "ready" || state.stale) && (
        <div className="flex justify-center">
          <Button onClick={onGenerate} icon={report ? <RefreshCw className="size-4" aria-hidden /> : <Target className="size-4" aria-hidden />}>
            {state.stage === "failed" ? "Try again" : report ? "Compare again" : "Compare with my plan"}
          </Button>
        </div>
      )}

      {report && <Report report={report} onJump={onJump} />}
    </div>
  );
}

function PlanCard({ plan, disabled, onEdit }: { plan: RecordingLessonPlan; disabled: boolean; onEdit: () => void }) {
  return (
    <section aria-labelledby="plan-heading" className="rounded-[22px] border border-line bg-paper p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 id="plan-heading" className="flex items-center gap-2 font-display text-lg font-medium text-ink">
            <ListTodo className="size-[18px] text-brand-600" aria-hidden />
            Planned objectives
          </h3>
          <p className="mt-0.5 text-sm text-ink-muted">{planSourceText(plan)}</p>
        </div>
        <Button variant="secondary" size="sm" disabled={disabled} onClick={onEdit} icon={<Pencil className="size-4" aria-hidden />}>
          {plan.objectives.length ? "Edit plan" : "Write a plan"}
        </Button>
      </div>
      {plan.objectives.length > 0 && (
        <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm text-ink">
          {plan.objectives.map((o) => (
            <li key={o.key} className="break-words">
              {o.text}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function Report({ report, onJump }: { report: LessonCoverageReport; onJump: (evidence: EvidenceRef) => void }) {
  const { transcript } = report;
  return (
    <div className="space-y-7" data-testid="coverage-report">
      {report.objectives.length > 0 && (
        <ul className="flex flex-wrap items-center gap-2" aria-label="Objectives by status">
          {statusCounts(report).map(({ status, count }) => (
            <li key={status}>
              <StatusBadge status={status} count={count} />
            </li>
          ))}
        </ul>
      )}

      {!transcript.reliable && (
        <div role="note" className="flex gap-3 rounded-2xl border border-dashed border-brand-300 bg-white p-4 text-sm" data-testid="coverage-limits">
          <CircleHelp className="mt-0.5 size-4 shrink-0 text-brand-600" aria-hidden />
          <div>
            <p className="font-semibold text-ink">This transcript can&apos;t be used to spot gaps</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-ink-muted">
              {transcript.limits.map((limit) => (
                <li key={limit}>{LIMIT_LABEL[limit]}</li>
              ))}
            </ul>
            <p className="mt-1 text-ink-muted">Objectives without evidence are shown as “Can&apos;t tell”, not as gaps.</p>
          </div>
        </div>
      )}

      {report.objectives.length > 0 && (
        <section aria-labelledby="objectives-heading">
          <h3 id="objectives-heading" className="font-display text-lg font-medium text-ink">
            Objectives
          </h3>
          <ul className="mt-3 space-y-3">
            {report.objectives.map((o) => (
              <ObjectiveCard key={o.key} objective={o} onJump={onJump} />
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="events-heading">
        <h3 id="events-heading" className="font-display text-lg font-medium text-ink">
          What the lesson contained
        </h3>
        {report.events.length === 0 ? (
          <p className="mt-2 text-sm text-ink-muted">No teaching moments could be picked out of the transcript.</p>
        ) : (
          <div className="mt-3 grid grid-cols-1 gap-4 lg:grid-cols-3">
            {EVENT_GROUPS.map(({ kind, title }) => (
              <EventGroup key={kind} title={title}>
                {report.events
                  .filter((e) => e.kind === kind)
                  .map((e) => (
                    <li key={e.event_id}>
                      <p className="text-sm break-words text-ink">{e.label}</p>
                      <div className="mt-1.5 flex flex-wrap gap-1.5">
                        {e.evidence.map((ref) => (
                          <EvidenceChip key={ref.segment_id} evidence={ref} onJump={onJump} showQuote={false} />
                        ))}
                      </div>
                    </li>
                  ))}
              </EventGroup>
            ))}
          </div>
        )}
      </section>

      <div className="flex gap-3 rounded-2xl bg-brand-50/80 p-4 text-[13px] text-ink-muted">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-brand-600" aria-hidden />
        <div>
          <p>{report.disclaimer}</p>
          <p className="mt-1">Made on {formatDateTime(report.generated_at)} and saved. Reopening this tab doesn&apos;t call the AI.</p>
        </div>
      </div>
    </div>
  );
}

function ObjectiveCard({ objective, onJump }: { objective: ObjectiveCoverage; onJump: (evidence: EvidenceRef) => void }) {
  const questions = objective.question_ids.length;
  return (
    <li className="rounded-[22px] border border-line bg-white p-5" data-status={objective.status}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="min-w-0 flex-1 text-[15px] font-medium break-words text-ink">{objective.text}</p>
        <StatusBadge status={objective.status} />
      </div>
      <p className="mt-2 text-sm text-ink-muted">{objective.explanation}</p>
      {objective.evidence.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {objective.evidence.map((ref) => (
            <EvidenceChip key={ref.segment_id} evidence={ref} onJump={onJump} />
          ))}
        </div>
      )}
      {objective.unclear_evidence.length > 0 && (
        <div className="mt-3">
          <p className="text-xs text-ink-muted">Hard-to-hear lines that may be about this (not counted):</p>
          <div className="mt-1.5 flex flex-wrap gap-2">
            {objective.unclear_evidence.map((ref) => (
              <EvidenceChip key={ref.segment_id} evidence={ref} onJump={onJump} showQuote={false} />
            ))}
          </div>
        </div>
      )}
      {questions > 0 && objective.status !== "covered" && (
        <p className="mt-3 text-xs text-ink-muted">
          {questions} curriculum practice {questions === 1 ? "question is" : "questions are"} available for this objective.
        </p>
      )}
    </li>
  );
}

function EventGroup({ title, children }: { title: string; children: ReactNode[] }) {
  return (
    <div className="min-w-0 rounded-[22px] border border-line bg-paper p-4">
      <h4 className="text-sm font-semibold text-ink">
        {title} <span className="font-normal text-ink-muted">({children.length})</span>
      </h4>
      {children.length === 0 ? (
        <p className="mt-2 text-[13px] text-ink-muted">None found in the transcript.</p>
      ) : (
        <ul className="mt-3 space-y-3">{children}</ul>
      )}
    </div>
  );
}
