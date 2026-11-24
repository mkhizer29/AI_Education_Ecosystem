"use client";

import {
  BookOpen,
  Eye,
  Gauge,
  Info,
  Lightbulb,
  LoaderCircle,
  MessagesSquare,
  Presentation,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  TriangleAlert,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";

import type { EvidenceRef, Recording, TeachingObservation } from "@/lib/api/types";
import { ApiNotice } from "../components/api-notice";
import { Badge, SampleBadge } from "../components/badge";
import { Button } from "../components/button";
import { EmptyState } from "../components/empty-state";
import { EvidenceChip } from "../components/evidence-chip";
import { SkeletonRows } from "../components/skeleton";
import { sampleFeedback } from "../demo/sample-data";
import { formatDateTime } from "../lib/format";
import { generateFeedback, getFeedback, getTopic } from "../lib/teacher-api";
import { useTeacherWorkspace } from "../lib/teacher-context";
import { useApiMutation } from "../lib/use-api-mutation";
import { useApiQuery } from "../lib/use-api-query";
import {
  FEEDBACK_POLL_MS,
  feedbackStage,
  generateFailureHint,
  splitFeedback,
  topicMismatch,
} from "./feedback-state";
import { NotReady } from "./not-ready";

const CATEGORY: Record<TeachingObservation["category"], { label: string; icon: ReactNode }> = {
  coverage: { label: "Curriculum coverage", icon: <BookOpen className="size-3.5" aria-hidden /> },
  examples: { label: "Examples", icon: <Presentation className="size-3.5" aria-hidden /> },
  understanding_checks: { label: "Understanding checks", icon: <MessagesSquare className="size-3.5" aria-hidden /> },
  pacing: { label: "Pacing", icon: <Gauge className="size-3.5" aria-hidden /> },
  clarity: { label: "Clarity", icon: <Lightbulb className="size-3.5" aria-hidden /> },
  other: { label: "Other", icon: <Info className="size-3.5" aria-hidden /> },
};

function ObservationCard({
  item,
  onJump,
  objectiveText,
}: {
  item: TeachingObservation;
  onJump: (evidence: EvidenceRef) => void;
  objectiveText?: string;
}) {
  const suggestion = item.kind === "suggestion";
  return (
    <li
      data-testid={suggestion ? "feedback-suggestion" : "feedback-observation"}
      className={`rounded-[22px] border p-5 ${
        suggestion ? "border-dashed border-lilac-300 bg-gradient-to-br from-lilac-50 to-white" : "border-lilac-100 bg-white"
      }`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={suggestion ? "lilac" : "neutral"} icon={CATEGORY[item.category].icon}>
          {CATEGORY[item.category].label}
        </Badge>
        {suggestion && <span className="text-xs font-medium text-lilac-700">Tentative</span>}
        {objectiveText && <span className="text-xs text-ink-muted">Objective: {objectiveText}</span>}
      </div>
      <p className="mt-3 text-[15px] leading-relaxed text-ink">{item.text}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {item.evidence.length > 0 ? (
          item.evidence.map((e) => <EvidenceChip key={`${e.segment_id}-${e.start_ms}`} evidence={e} onJump={onJump} />)
        ) : (
          <span className="text-xs text-ink-muted italic">No direct transcript evidence — treat as a general idea.</span>
        )}
      </div>
    </li>
  );
}

function Section({
  id,
  icon,
  title,
  description,
  empty,
  items,
  onJump,
  objectiveText,
}: {
  id: string;
  icon: ReactNode;
  title: string;
  description: string;
  empty: string;
  items: TeachingObservation[];
  onJump: (evidence: EvidenceRef) => void;
  objectiveText: (id: string | null | undefined) => string | undefined;
}) {
  return (
    <section aria-labelledby={id}>
      <h3 id={id} className="flex items-center gap-2 font-display text-lg font-medium text-ink">
        {icon}
        {title}
      </h3>
      <p className="mt-0.5 text-sm text-ink-muted">{description}</p>
      {items.length === 0 ? (
        <p className="mt-3 text-sm text-ink-muted">{empty}</p>
      ) : (
        <ul className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-2">
          {items.map((o) => (
            <ObservationCard key={o.observation_id} item={o} onJump={onJump} objectiveText={objectiveText(o.objective_id)} />
          ))}
        </ul>
      )}
    </section>
  );
}

/** Seconds since `start` while generating (a real elapsed counter, not a fake progress bar). */
function useElapsed(start: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (start === null) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [start]);
  return start === null ? 0 : Math.max(0, Math.round((now - start) / 1000));
}

export function FeedbackPanel({
  recording,
  onJump,
  onProcessStarted,
}: {
  recording: Recording;
  onJump: (evidence: EvidenceRef) => void;
  onProcessStarted: (recording: Recording) => void;
}) {
  const { topicName } = useTeacherWorkspace();
  const recordingId = recording.recording_id;
  const ready = recording.status === "ready";
  // Reads stored feedback only. Sample data is used ONLY if this endpoint answers 501 and the
  // teacher switched sample preview on — never in place of a real response.
  const feedback = useApiQuery(ready ? `feedback:${recordingId}` : null, () => getFeedback(recordingId), {
    sample: sampleFeedback(recordingId),
  });
  // Objectives of the recording's own topic (not the workspace topic selector).
  const topicId = recording.topic_id ?? null;
  const topic = useApiQuery(topicId ? `topic:${topicId}` : null, () => getTopic(topicId as string));
  const generate = useApiMutation(generateFeedback);
  const [startedAt, setStartedAt] = useState<number | null>(null);

  const state = feedbackStage(recording.status, feedback, generate.state);
  const waitingForOther = state.stage === "generating" && !state.byThisPage;
  const elapsed = useElapsed(state.stage === "generating" ? (startedAt ?? 0) : null);

  // Another tab/request is generating: re-read until it is stored.
  const reload = feedback.reload;
  useEffect(() => {
    if (!waitingForOther) return;
    const timer = window.setInterval(reload, FEEDBACK_POLL_MS);
    return () => window.clearInterval(timer);
  }, [waitingForOther, reload]);

  async function onGenerate() {
    setStartedAt(Date.now());
    const result = await generate.run(recordingId);
    if (result.status === "success") feedback.reload(); // read back the stored copy
  }

  const objectives = topic.status === "success" ? topic.data.objectives : [];
  const objectiveText = (id: string | null | undefined) => objectives.find((o) => o.objective_id === id)?.description;

  switch (state.stage) {
    case "processing_required":
      return <NotReady recording={recording} what="teaching feedback" onStarted={onProcessStarted} />;
    case "loading":
      return <SkeletonRows label="Loading teaching feedback" />;
    case "error":
      return (
        <ApiNotice problem={state.problem} subject="Teaching feedback" onRetry={feedback.reload} allowPreview />
      );
    case "not_generated":
    case "generate_failed":
      return (
        <div className="space-y-5" data-testid="feedback-generate">
          <EmptyState
            icon={<Lightbulb className="size-5" aria-hidden />}
            title="Reflect on this lesson"
            description={
              <>
                Get evidence-linked observations about what you taught — topics, examples and questions you asked —
                plus a few tentative suggestions. It&apos;s generated once from this recording&apos;s transcript and
                saved, so it won&apos;t use the AI again when you come back. No scores or ratings.
              </>
            }
            action={
              <Button onClick={onGenerate} icon={<Sparkles className="size-4" aria-hidden />}>
                {state.stage === "generate_failed" ? "Try again" : "Generate teaching feedback"}
              </Button>
            }
          />
          {state.stage === "generate_failed" && (
            <div role="alert" data-testid="feedback-error" className="flex gap-3 rounded-2xl border border-rose-200 bg-rose-50/70 p-4 text-sm">
              <TriangleAlert className="mt-0.5 size-4 shrink-0 text-rose-700" aria-hidden />
              <div>
                <p className="font-semibold text-ink">Feedback wasn&apos;t generated — nothing was saved</p>
                <p className="mt-0.5 text-ink-muted">{generateFailureHint(state.problem)}</p>
                {state.problem.kind === "ai_not_configured" && (
                  <p className="mt-1 text-ink-muted">
                    Ask an admin to set {(state.problem.variables ?? []).join(", ")} in the backend .env.
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      );
    case "generating":
      return (
        <div role="status" aria-live="polite" data-testid="feedback-generating" className="flex flex-col items-center px-4 py-10 text-center">
          <span className="grid size-14 place-items-center rounded-2xl bg-lilac-100 text-lilac-600">
            <LoaderCircle className="size-6 motion-safe:animate-spin" aria-hidden />
          </span>
          <p className="mt-4 font-display text-lg font-medium text-ink">Reading your lesson…</p>
          <p className="mt-1 max-w-md text-sm text-ink-muted">
            {state.byThisPage
              ? "Finding topics, examples and questions in the transcript, then checking every point against the exact lines it cites. Usually under a minute; long lessons can take a few minutes on the free AI tier."
              : "Feedback for this lesson is being generated in another tab or request. This page will update when it's saved."}
          </p>
          {state.byThisPage && <p className="mt-3 font-mono text-xs text-ink-soft">{elapsed}s elapsed</p>}
        </div>
      );
    case "ready": {
      const { feedback: data, isSample } = state;
      const { observed, suggestions } = splitFeedback(data.observations);
      const mismatch =
        !isSample && topic.status === "success"
          ? topicMismatch(data, topicId, objectives.map((o) => o.objective_id))
          : false;
      return (
        <div className="space-y-7" data-testid="feedback-ready">
          <div className="flex gap-3 rounded-2xl bg-lilac-50/80 p-4 text-[13px] text-ink-muted">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-lilac-600" aria-hidden />
            <div className="flex-1">
              <p data-testid="feedback-disclaimer">{data.disclaimer}</p>
              <p className="mt-1">
                Feedback never includes a score or rating of your teaching, and it says nothing about what students
                understood — that needs their practice evidence (Student insights).
              </p>
            </div>
            {isSample && <SampleBadge className="self-start" />}
          </div>

          {mismatch && (
            <p role="note" className="flex gap-2 rounded-2xl border border-amber-200 bg-amber-50/70 p-3 text-[13px] text-ink-muted">
              <Info className="mt-0.5 size-4 shrink-0 text-amber-700" aria-hidden />
              <span>
                This lesson is linked to <span className="font-medium text-ink">{topicName(topicId)}</span>, but none of
                the observations matched that topic&apos;s objectives. The recording may be linked to the wrong topic, so
                it isn&apos;t connected to that topic&apos;s student insights.
              </span>
            </p>
          )}

          <Section
            id="observed-heading"
            icon={<Eye className="size-[18px] text-lilac-600" aria-hidden />}
            title="Observed in the recording"
            description="What the transcript shows, each linked to the moment it happened."
            empty="No observations with clear transcript evidence for this lesson."
            items={observed}
            onJump={onJump}
            objectiveText={objectiveText}
          />
          <Section
            id="suggestions-heading"
            icon={<Sparkles className="size-[18px] text-lilac-600" aria-hidden />}
            title="Suggestions to consider"
            description="AI-generated and tentative — ideas that build on moments in this lesson."
            empty="No suggestions for this lesson."
            items={suggestions}
            onJump={onJump}
            objectiveText={objectiveText}
          />

          <p className="flex items-start gap-2 border-t border-lilac-100 pt-4 text-xs text-ink-soft">
            <RefreshCw className="mt-px size-3.5 shrink-0" aria-hidden />
            {isSample
              ? "Sample data for preview only — not generated from this recording."
              : `Generated on ${formatDateTime(data.created_at)} and saved. Reopening this tab doesn't call the AI again.`}
          </p>
        </div>
      );
    }
  }
}
