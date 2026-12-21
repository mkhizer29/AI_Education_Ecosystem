"use client";

import { ClipboardCheck, X } from "lucide-react";

import type { Question, StudentTopicEvidence, UserSummary } from "@/lib/api/types";
import { Avatar } from "../components/avatar";
import { Badge, SampleBadge } from "../components/badge";
import { Button, ButtonLink } from "../components/button";
import { QueryView } from "../components/query-view";
import { sampleAttemptHistory } from "../demo/sample-data";
import { formatDateTime, shortName } from "../lib/format";
import { getStudentAttempts } from "../lib/teacher-api";
import { useApiQuery } from "../lib/use-api-query";
import { assignHref } from "./teaching-links";

export function StudentDetail({
  student,
  topicId,
  evidence,
  questions,
  misconceptionLabel,
  onClose,
}: {
  student: UserSummary;
  topicId: string;
  evidence: StudentTopicEvidence | null;
  questions: Question[];
  misconceptionLabel: (id: string) => string;
  onClose: () => void;
}) {
  const attempts = useApiQuery(
    `attempts:${student.user_id}:${topicId}`,
    () => getStudentAttempts(student.user_id, topicId),
    { sample: sampleAttemptHistory(student.user_id) },
  );
  const questionTitle = (id: string) => questions.find((q) => q.question_id === id)?.title ?? id;
  const focus = evidence?.misconceptions[0]?.misconception_id;

  return (
    <section aria-labelledby="student-detail-heading" className="space-y-6">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <Avatar name={student.display_name} seed={student.user_id} size="lg" />
          <div>
            <h2 id="student-detail-heading" className="font-display text-xl font-medium text-ink">
              {shortName(student.display_name)}
            </h2>
            <p className="text-xs text-ink-muted">{student.user_id}</p>
          </div>
        </div>
        <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close student details">
          <X className="size-4" aria-hidden />
        </Button>
      </div>

      {evidence?.mastery && (
        <p className="rounded-2xl bg-brand-50/80 p-3 text-[13px] text-ink-muted" data-testid="mastery">
          Estimated mastery ·{" "}
          <span className="font-medium text-ink">{Math.round(evidence.mastery.value * 100)}%</span> ·{" "}
          {evidence.mastery.method} · based on {evidence.mastery.evidence_count} pieces of evidence
        </p>
      )}

      <div>
        <h3 className="text-xs font-semibold tracking-[0.12em] text-ink-soft uppercase">Misconception evidence</h3>
        {!evidence ? (
          <p className="mt-2 text-sm text-ink-muted">Learning evidence is unavailable.</p>
        ) : evidence.misconceptions.length === 0 && evidence.attempts_count === 0 && !evidence.mastery ? (
          <p className="mt-2 text-sm text-ink-muted">No tutor or practice evidence has been recorded for this topic yet.</p>
        ) : evidence.misconceptions.length === 0 ? (
          <p className="mt-2 text-sm text-ink-muted">No recurring mistakes detected on this topic.</p>
        ) : (
          <ul className="mt-3 space-y-3">
            {evidence.misconceptions.map((m) => (
              <li key={m.misconception_id} className="rounded-2xl bg-brand-50/80 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-medium text-ink">{m.label}</p>
                  <Badge tone="neutral">
                    {m.occurrences}× · last {formatDateTime(m.last_seen_at)}
                  </Badge>
                </div>
                {Boolean(m.tutor_occurrences) && (
                  <p className="mt-1 text-xs text-ink-muted">From tutor answers · {m.tutor_occurrences}</p>
                )}
                <div className="mt-2 flex flex-wrap gap-2">
                  {m.examples.map((ex) => (
                    <code
                      key={ex.step_id}
                      className="rounded-lg bg-white px-2 py-1 font-mono text-[12px] text-brand-800 ring-1 ring-brand-100"
                    >
                      {ex.expression}
                    </code>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-semibold tracking-[0.12em] text-ink-soft uppercase">Attempt history</h3>
          {attempts.status === "success" && attempts.isSample && <SampleBadge />}
        </div>
        <div className="mt-3">
          <QueryView query={attempts} subject="Attempt history" allowPreview compact>
            {(data) =>
              data.attempts.length === 0 ? (
                <p className="text-sm text-ink-muted">No attempts on this topic yet.</p>
              ) : (
                <ol className="space-y-2">
                  {data.attempts.map((a) => (
                    <li key={a.attempt_id} className="rounded-2xl border border-brand-100 p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-sm font-medium text-ink">{questionTitle(a.question_id)}</p>
                        <Badge tone={a.status === "completed" ? "success" : "brand"}>
                          {a.status === "completed" ? "Completed" : a.status === "in_progress" ? "In progress" : "Abandoned"}
                        </Badge>
                      </div>
                      <p className="mt-1 text-[13px] text-ink-muted">
                        {a.steps_submitted} steps · {a.incorrect_steps} incorrect · {a.hints_used} hints
                        {a.max_hint_level_used > 0 && ` (up to level ${a.max_hint_level_used})`} ·{" "}
                        {formatDateTime(a.started_at)}
                      </p>
                      {a.misconception_ids.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {a.misconception_ids.map((id) => (
                            <Badge key={id}>{misconceptionLabel(id)}</Badge>
                          ))}
                        </div>
                      )}
                    </li>
                  ))}
                </ol>
              )
            }
          </QueryView>
        </div>
      </div>

      <ButtonLink
        href={assignHref(topicId, [student.user_id], focus)}
        icon={<ClipboardCheck className="size-4" aria-hidden />}
        className="w-full"
      >
        Assign revision to {shortName(student.display_name)}
      </ButtonLink>
    </section>
  );
}
