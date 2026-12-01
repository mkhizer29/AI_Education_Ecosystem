"use client";

import { AudioLines, ClipboardCheck, Info, Link2 } from "lucide-react";
import { useRouter } from "next/navigation";

import type { ClassTopicInsights, Concept, LessonSummary } from "@/lib/api/types";
import { evidenceHref } from "../assistant/ta-state";
import { Badge, SampleBadge } from "../components/badge";
import { ButtonLink } from "../components/button";
import { Card, CardHeader } from "../components/card";
import { EvidenceChip } from "../components/evidence-chip";
import { SkeletonRows } from "../components/skeleton";
import { getSummary } from "../lib/teacher-api";
import type { Query } from "../lib/use-api-query";
import { useApiQuery } from "../lib/use-api-query";
import { useRecordings } from "../recordings/use-recordings";
import { affectedShare, assignHref, lessonCoverage, practiceSide } from "./teaching-links";

/**
 * "What you taught" (P08 summaries of lessons linked to this topic) next to "what students
 * struggled with" (P15 class insights), joined by curriculum concept. Suggestions only — never a
 * claim that a lesson caused a mistake. Sample practice data is never linked to real lessons.
 */
export function TeachingPracticeCard({
  topicId,
  topicLabel,
  concepts,
  insights,
}: {
  topicId: string;
  topicLabel: string;
  concepts: Concept[];
  insights: Query<ClassTopicInsights>;
}) {
  const router = useRouter();
  const recordings = useRecordings();
  const linked =
    recordings.status === "success"
      ? recordings.data.recordings.filter((r) => r.topic_id === topicId && r.status === "ready")
      : [];
  const linkedKey = linked.map((r) => r.recording_id).join(",");
  const summaries = useApiQuery(
    recordings.status === "success" ? `topic-summaries:${topicId}:${linkedKey}` : null,
    async () => {
      const entries = await Promise.all(
        linked.map(async (r) => [r.recording_id, await getSummary(r.recording_id).catch(() => null)] as const),
      );
      return Object.fromEntries(entries) as Record<string, LessonSummary | null>;
    },
  );

  const conceptName = (id: string) => concepts.find((c) => c.concept_id === id)?.name ?? id;
  const coverage =
    summaries.status === "success"
      ? lessonCoverage(
          topicId,
          linked.map((recording) => ({ recording, summary: summaries.data[recording.recording_id] ?? null })),
          concepts.map((c) => c.concept_id),
        )
      : [];
  const practice = practiceSide(insights, coverage);
  const loading = recordings.status === "loading" || summaries.status === "loading" || summaries.status === "idle";

  return (
    <Card className="p-6" data-testid="teaching-practice">
      <CardHeader
        icon={<Link2 className="size-[18px]" aria-hidden />}
        title="Teaching and practice"
        description={`Your processed lessons on ${topicLabel}, next to what students got wrong in practice — joined by curriculum concept.`}
        action={practice?.kind === "sample" && <SampleBadge />}
      />
      <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-2">
        <section aria-labelledby="taught-heading">
          <h3 id="taught-heading" className="text-xs font-semibold tracking-[0.12em] text-ink-soft uppercase">
            What you taught
          </h3>
          {loading ? (
            <SkeletonRows label="Loading lessons" />
          ) : recordings.status === "error" ? (
            <p className="mt-3 text-sm text-ink-muted">Your lessons couldn&apos;t be loaded.</p>
          ) : coverage.length === 0 ? (
            <p className="mt-3 text-sm text-ink-muted">No processed lessons are linked to this topic yet.</p>
          ) : (
            <ul className="mt-3 space-y-3">
              {coverage.map((lesson) => (
                <li key={lesson.recordingId} className="rounded-[20px] border border-brand-100 p-4">
                  <p className="flex items-center gap-2 font-medium text-ink">
                    <AudioLines className="size-4 text-brand-600" aria-hidden />
                    {lesson.title}
                  </p>
                  {lesson.possibleMismatch ? (
                    <p className="mt-2 flex gap-2 text-[13px] text-ink-muted" data-testid="lesson-mismatch">
                      <Info className="mt-0.5 size-3.5 shrink-0 text-amber-700" aria-hidden />
                      Linked to this topic, but none of its covered topics matched this topic&apos;s concepts. It may be
                      linked to the wrong topic, so it isn&apos;t connected to students&apos; practice here.
                    </p>
                  ) : (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {Object.keys(lesson.concepts).map((id) => (
                        <Badge key={id}>{conceptName(id)}</Badge>
                      ))}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section aria-labelledby="focus-heading">
          <h3 id="focus-heading" className="text-xs font-semibold tracking-[0.12em] text-ink-soft uppercase">
            Possible revision focus
          </h3>
          {practice === null ? (
            <SkeletonRows label="Loading practice evidence" />
          ) : practice.kind === "unavailable" ? (
            <p className="mt-3 text-sm text-ink-muted" data-testid="practice-unavailable">
              Students&apos; practice evidence will be linked here when Learning Intelligence (P15 · Kabeer) is available.
              Nothing is inferred from your lessons alone.
            </p>
          ) : practice.kind === "sample" ? (
            <p className="mt-3 text-sm text-ink-muted">
              Sample practice data is shown above for preview only, so it isn&apos;t linked to your real lessons.
            </p>
          ) : practice.kind === "no_attempts" ? (
            <p className="mt-3 text-sm text-ink-muted">
              No practice evidence yet: no student in this class has attempted this topic. That doesn&apos;t mean the topic
              is understood.
            </p>
          ) : practice.focus.length === 0 ? (
            <p className="mt-3 text-sm text-ink-muted">No recurring misconceptions in students&apos; attempts so far.</p>
          ) : (
            <ul className="mt-3 space-y-3">
              {practice.focus.map(({ misconception: m, affected, studentCount, moments }) => (
                <li key={m.misconception_id} className="rounded-[20px] bg-brand-50/70 p-4" data-testid="revision-focus">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <p className="font-medium text-ink">{m.label}</p>
                    <Badge tone="neutral">
                      {affected} of {studentCount} students · {affectedShare(affected, studentCount)}%
                    </Badge>
                  </div>
                  {m.concept_id && <p className="mt-1 text-xs text-ink-muted">Concept: {conceptName(m.concept_id)}</p>}
                  {moments.length > 0 ? (
                    <div className="mt-3 space-y-2">
                      <p className="text-[13px] text-ink-muted">Where this concept came up in your lessons:</p>
                      {moments.map((moment) => (
                        <div key={`${moment.recordingId}-${moment.label}`} className="flex flex-wrap items-center gap-2">
                          <span className="text-xs text-ink">{moment.title}:</span>
                          {moment.evidence.slice(0, 2).map((e) => (
                            <EvidenceChip
                              key={`${e.segment_id}-${e.start_ms}`}
                              evidence={e}
                              showQuote={false}
                              onJump={(ev) =>
                                ev.segment_id && router.push(evidenceHref(ev.recording_id, ev.segment_id))
                              }
                            />
                          ))}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="mt-2 text-[13px] text-ink-muted">No linked lesson moment for this concept.</p>
                  )}
                  <p className="mt-3 text-xs text-ink-soft">
                    A suggestion from practice evidence — not a judgement of how it was taught.
                  </p>
                  <ButtonLink
                    href={assignHref(topicId, m.affected_student_ids, m.misconception_id)}
                    variant="soft"
                    size="sm"
                    className="mt-3"
                    icon={<ClipboardCheck className="size-4" aria-hidden />}
                  >
                    Assign revision
                  </ButtonLink>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </Card>
  );
}
