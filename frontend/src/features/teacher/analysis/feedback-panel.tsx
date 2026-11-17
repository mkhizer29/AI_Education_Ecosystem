"use client";

import { BookOpen, Eye, Gauge, Info, Lightbulb, MessagesSquare, Presentation, Sparkles } from "lucide-react";
import type { ReactNode } from "react";

import type { EvidenceRef, TeachingObservation } from "@/lib/api/types";
import { Badge, SampleBadge } from "../components/badge";
import { EvidenceChip } from "../components/evidence-chip";
import { QueryView } from "../components/query-view";
import { sampleFeedback } from "../demo/sample-data";
import { getFeedback } from "../lib/teacher-api";
import { useTeacherWorkspace } from "../lib/teacher-context";
import { useApiQuery } from "../lib/use-api-query";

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
      className={`rounded-[22px] border p-5 ${
        suggestion ? "border-dashed border-lilac-300 bg-gradient-to-br from-lilac-50 to-white" : "border-lilac-100 bg-white"
      }`}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={suggestion ? "lilac" : "neutral"} icon={CATEGORY[item.category].icon}>
          {CATEGORY[item.category].label}
        </Badge>
        {objectiveText && <span className="text-xs text-ink-muted">Objective: {objectiveText}</span>}
      </div>
      <p className="mt-3 text-[15px] leading-relaxed text-ink">{item.text}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {item.evidence.length > 0 ? (
          item.evidence.map((e) => <EvidenceChip key={`${e.segment_id}-${e.start_ms}`} evidence={e} onJump={onJump} />)
        ) : (
          <span className="text-xs text-ink-muted italic">No direct transcript evidence — treat as a tentative idea.</span>
        )}
      </div>
    </li>
  );
}

export function FeedbackPanel({
  recordingId,
  onJump,
}: {
  recordingId: string;
  onJump: (evidence: EvidenceRef) => void;
}) {
  const { topic } = useTeacherWorkspace();
  const feedback = useApiQuery(`feedback:${recordingId}`, () => getFeedback(recordingId), {
    sample: sampleFeedback(recordingId),
  });
  const objectives = topic.status === "success" ? topic.data.objectives : [];
  const objectiveText = (id: string | null | undefined) => objectives.find((o) => o.objective_id === id)?.description;

  return (
    <QueryView query={feedback} subject="Teaching feedback" allowPreview>
      {(data, isSample) => {
        const observed = data.observations.filter((o) => o.kind === "observation");
        const suggestions = data.observations.filter((o) => o.kind === "suggestion");
        return (
          <div className="space-y-7">
            <div className="flex gap-3 rounded-2xl bg-lilac-50/80 p-4 text-[13px] text-ink-muted">
              <Info className="mt-0.5 size-4 shrink-0 text-lilac-600" aria-hidden />
              <div className="flex-1">
                <p>{data.disclaimer}</p>
                <p className="mt-1">Feedback never includes a score or rating of your teaching.</p>
              </div>
              {isSample && <SampleBadge className="self-start" />}
            </div>

            <section aria-labelledby="observed-heading">
              <h3 id="observed-heading" className="flex items-center gap-2 font-display text-lg font-medium text-ink">
                <Eye className="size-[18px] text-lilac-600" aria-hidden />
                Observed in the recording
              </h3>
              <p className="mt-0.5 text-sm text-ink-muted">Factual patterns, each linked to the moment it happened.</p>
              {observed.length === 0 ? (
                <p className="mt-3 text-sm text-ink-muted">No observations for this lesson.</p>
              ) : (
                <ul className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-2">
                  {observed.map((o) => (
                    <ObservationCard key={o.observation_id} item={o} onJump={onJump} objectiveText={objectiveText(o.objective_id)} />
                  ))}
                </ul>
              )}
            </section>

            <section aria-labelledby="suggestions-heading">
              <h3 id="suggestions-heading" className="flex items-center gap-2 font-display text-lg font-medium text-ink">
                <Sparkles className="size-[18px] text-lilac-600" aria-hidden />
                Suggestions to consider
              </h3>
              <p className="mt-0.5 text-sm text-ink-muted">
                AI-generated and tentative — possible missing explanations or extra practice.
              </p>
              {suggestions.length === 0 ? (
                <p className="mt-3 text-sm text-ink-muted">No suggestions for this lesson.</p>
              ) : (
                <ul className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-2">
                  {suggestions.map((o) => (
                    <ObservationCard key={o.observation_id} item={o} onJump={onJump} objectiveText={objectiveText(o.objective_id)} />
                  ))}
                </ul>
              )}
            </section>
          </div>
        );
      }}
    </QueryView>
  );
}
