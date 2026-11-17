"use client";

import { BookOpen, Target } from "lucide-react";

import type { EvidenceRef } from "@/lib/api/types";
import { Badge, SampleBadge } from "../components/badge";
import { EvidenceChip } from "../components/evidence-chip";
import { QueryView } from "../components/query-view";
import { sampleSummary } from "../demo/sample-data";
import { getSummary } from "../lib/teacher-api";
import { useTeacherWorkspace } from "../lib/teacher-context";
import { useApiQuery } from "../lib/use-api-query";

export function SummaryPanel({
  recordingId,
  onJump,
}: {
  recordingId: string;
  onJump: (evidence: EvidenceRef) => void;
}) {
  const { topic } = useTeacherWorkspace();
  const summary = useApiQuery(`summary:${recordingId}`, () => getSummary(recordingId), {
    sample: sampleSummary(recordingId),
  });
  const concepts = topic.status === "success" ? topic.data.concepts : [];
  const objectives = topic.status === "success" ? topic.data.objectives : [];

  return (
    <QueryView query={summary} subject="Lesson summaries" allowPreview>
      {(data, isSample) => (
        <div className="space-y-7">
          <section>
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold tracking-[0.12em] text-ink-soft uppercase">Lesson overview</h3>
              {isSample && <SampleBadge />}
            </div>
            <p className="mt-3 font-display text-[19px] leading-relaxed text-ink">{data.summary}</p>
          </section>

          {data.key_points.length > 0 && (
            <section>
              <h3 className="text-xs font-semibold tracking-[0.12em] text-ink-soft uppercase">Key points</h3>
              <ul className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                {data.key_points.map((point, i) => (
                  <li key={point} className="flex gap-3 rounded-2xl bg-lilac-50/80 p-4 text-sm text-ink">
                    <span className="grid size-6 shrink-0 place-items-center rounded-full bg-white text-xs font-semibold text-lilac-600 shadow-soft">
                      {i + 1}
                    </span>
                    {point}
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section>
            <h3 className="text-xs font-semibold tracking-[0.12em] text-ink-soft uppercase">Curriculum topics covered</h3>
            {data.topics_covered.length === 0 ? (
              <p className="mt-3 text-sm text-ink-muted">No curriculum topics were identified in this recording.</p>
            ) : (
              <ul className="mt-3 space-y-3">
                {data.topics_covered.map((t) => {
                  const concept = concepts.find((c) => c.concept_id === t.concept_id);
                  const objective = objectives.find((o) => o.objective_id === t.objective_id);
                  return (
                    <li key={t.label} className="rounded-[20px] border border-lilac-100 p-4">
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
        </div>
      )}
    </QueryView>
  );
}
