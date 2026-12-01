"use client";

import { BookOpen, Info, Target } from "lucide-react";

import type { EvidenceRef, Recording } from "@/lib/api/types";
import { Badge } from "../components/badge";
import { EvidenceChip } from "../components/evidence-chip";
import { QueryView } from "../components/query-view";
import { formatDateTime } from "../lib/format";
import { getSummary } from "../lib/teacher-api";
import { useTeacherWorkspace } from "../lib/teacher-context";
import { useApiQuery } from "../lib/use-api-query";
import { summaryAvailable } from "../recordings/processing-state";
import { NotReady } from "./not-ready";

export function SummaryPanel({
  recording,
  onJump,
  onProcessStarted,
}: {
  recording: Recording;
  onJump: (evidence: EvidenceRef) => void;
  onProcessStarted: (recording: Recording) => void;
}) {
  const { topic } = useTeacherWorkspace();
  const available = summaryAvailable(recording);
  const summary = useApiQuery(available ? `summary:${recording.recording_id}` : null, () =>
    getSummary(recording.recording_id),
  );
  const concepts = topic.status === "success" ? topic.data.concepts : [];
  const objectives = topic.status === "success" ? topic.data.objectives : [];

  if (!available) {
    return <NotReady recording={recording} what="summary" onStarted={onProcessStarted} />;
  }

  return (
    <QueryView query={summary} subject="The lesson summary">
      {(data) => (
        <div className="space-y-7">
          <section>
            <h3 className="text-xs font-semibold tracking-[0.12em] text-ink-soft uppercase">Lesson overview</h3>
            <p className="mt-3 font-display text-[19px] leading-relaxed text-ink">{data.summary}</p>
          </section>

          {data.key_points.length > 0 && (
            <section>
              <h3 className="text-xs font-semibold tracking-[0.12em] text-ink-soft uppercase">Key points</h3>
              <ul className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                {data.key_points.map((point, i) => (
                  <li key={point} className="flex gap-3 rounded-2xl bg-brand-50/80 p-4 text-sm text-ink">
                    <span className="grid size-6 shrink-0 place-items-center rounded-full bg-white text-xs font-semibold text-brand-600 shadow-soft">
                      {i + 1}
                    </span>
                    {point}
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section>
            <h3 className="text-xs font-semibold tracking-[0.12em] text-ink-soft uppercase">Topics covered</h3>
            <p className="mt-1 text-xs text-ink-soft">Each topic links to the transcript lines that support it.</p>
            {data.topics_covered.length === 0 ? (
              <p className="mt-3 text-sm text-ink-muted">No topics with transcript evidence were identified.</p>
            ) : (
              <ul className="mt-3 space-y-3">
                {data.topics_covered.map((t) => {
                  const concept = concepts.find((c) => c.concept_id === t.concept_id);
                  const objective = objectives.find((o) => o.objective_id === t.objective_id);
                  return (
                    <li key={t.label} className="rounded-[20px] border border-brand-100 p-4">
                      <p className="font-medium text-ink">{t.label}</p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {concept && (
                          <Badge icon={<BookOpen className="size-3.5" aria-hidden />}>{concept.name}</Badge>
                        )}
                        {objective && (
                          <Badge tone="neutral" icon={<Target className="size-3.5" aria-hidden />}>
                            {objective.description}
                          </Badge>
                        )}
                      </div>
                      {t.evidence.length > 0 && (
                        <div className="mt-3 flex flex-wrap gap-2">
                          {t.evidence.map((e) => (
                            <EvidenceChip key={`${e.segment_id}-${e.start_ms}`} evidence={e} onJump={onJump} />
                          ))}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <p className="flex items-start gap-2 border-t border-brand-100 pt-4 text-xs text-ink-soft">
            <Info className="mt-px size-3.5 shrink-0" aria-hidden />
            AI-generated on {formatDateTime(data.created_at)} from this recording&apos;s transcript only. It describes
            what was said; it does not rate the lesson.
          </p>
        </div>
      )}
    </QueryView>
  );
}
