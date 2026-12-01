"use client";

import { ChevronRight, ClipboardCheck, Info, TriangleAlert, UserRound, Users } from "lucide-react";
import { useState } from "react";

import type { StudentTopicEvidence } from "@/lib/api/types";
import { Avatar } from "../components/avatar";
import { Badge, SampleBadge } from "../components/badge";
import { ButtonLink } from "../components/button";
import { Card, CardHeader } from "../components/card";
import { selectClass } from "../components/field";
import { PageHeader } from "../components/page-header";
import { QueryView } from "../components/query-view";
import { StatCard } from "../components/stat-card";
import { SAMPLE_CLASS_INSIGHTS, sampleRosterEvidence } from "../demo/sample-data";
import { pendingLabel } from "../lib/api-problem";
import { shortName } from "../lib/format";
import { getClassInsights, getClassRoster, getStudentEvidence, getTopicQuestions } from "../lib/teacher-api";
import { useTeacherWorkspace } from "../lib/teacher-context";
import { useApiQuery } from "../lib/use-api-query";
import { StudentDetail } from "./student-detail";
import { TeachingPracticeCard } from "./teaching-practice-card";
import { affectedShare, assignHref } from "./teaching-links";

export function InsightsView() {
  const { classId, topicId, setTopicId, topics, topic, topicName } = useTeacherWorkspace();
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const roster = useApiQuery(`roster:${classId}`, () => getClassRoster(classId));
  const insights = useApiQuery(`insights:${classId}:${topicId}`, () => getClassInsights(classId, topicId), {
    sample: SAMPLE_CLASS_INSIGHTS,
  });
  const questions = useApiQuery(`questions:${topicId}`, () => getTopicQuestions(topicId));
  const students = roster.status === "success" ? roster.data.roster.students : [];
  const studentKey = students.map((s) => s.user_id).join(",");
  const evidence = useApiQuery(
    roster.status === "success" ? `evidence:${topicId}:${studentKey}` : null,
    async () => {
      const entries = await Promise.all(
        students.map(async (s) => [s.user_id, await getStudentEvidence(s.user_id, topicId)] as const),
      );
      return Object.fromEntries(entries) as Record<string, StudentTopicEvidence>;
    },
    { sample: sampleRosterEvidence(students.map((s) => s.user_id)) },
  );

  const concepts = topic.status === "success" ? topic.data.concepts : [];
  const misconceptions = topic.status === "success" ? topic.data.misconceptions : [];
  const conceptName = (id: string | null | undefined) => concepts.find((c) => c.concept_id === id)?.name;
  const misconceptionLabel = (id: string) => misconceptions.find((m) => m.misconception_id === id)?.label ?? id;
  const studentName = (id: string) => {
    const s = students.find((x) => x.user_id === id);
    return s ? shortName(s.display_name) : id;
  };
  const evidenceMap = evidence.status === "success" ? evidence.data : null;
  const selected = students.find((s) => s.user_id === selectedId) ?? null;

  return (
    <div className="space-y-7">
      <PageHeader
        eyebrow="Student insights"
        title="How your class is learning"
        description="Practice results and tutor observations from linked students, grouped by curriculum concept."
        actions={
          <div className="w-full sm:w-72">
            <label htmlFor="insights-topic" className="sr-only">
              Topic
            </label>
            <select
              id="insights-topic"
              value={topicId}
              onChange={(e) => {
                setTopicId(e.target.value);
                setSelectedId(null);
              }}
              className={selectClass}
            >
              {topics.length === 0 && <option value={topicId}>{topicId}</option>}
              {topics.map((t) => (
                <option key={t.topic_id} value={t.topic_id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>
        }
      />

      <section aria-label="Class overview" className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard
          icon={<Users className="size-5" aria-hidden />}
          label="Students"
          loading={roster.status === "loading"}
          value={roster.status === "success" ? students.length : null}
          footnote={roster.status === "success" ? roster.data.roster.name : undefined}
        />
        <StatCard
          icon={<UserRound className="size-5" aria-hidden />}
          label="Practising this topic"
          loading={insights.status === "loading"}
          value={insights.status === "success" ? insights.data.students_with_attempts : null}
          footnote={
            insights.status === "error" && insights.problem.kind === "not_implemented"
              ? pendingLabel(insights.problem)
              : insights.status === "success" && insights.isSample
                ? <SampleBadge />
                : "With at least one attempt"
          }
        />
        <StatCard
          icon={<TriangleAlert className="size-5" aria-hidden />}
          label="Recurring misconceptions"
          loading={insights.status === "loading"}
          value={insights.status === "success" ? insights.data.misconceptions.length : null}
          footnote={insights.status === "success" && insights.isSample ? <SampleBadge /> : "Across the class"}
        />
        <StatCard
          icon={<Info className="size-5" aria-hidden />}
          label="Known misconceptions"
          loading={topic.status === "loading"}
          value={topic.status === "success" ? misconceptions.length : null}
          footnote="Defined for this topic"
        />
      </section>

      <Card className="p-6">
        <CardHeader
          icon={<TriangleAlert className="size-[18px]" aria-hidden />}
          title="Class-level weaknesses"
          description="Misconceptions detected in students' working, most common first."
          action={insights.status === "success" && insights.isSample && <SampleBadge />}
        />
        <div className="mt-5">
          <QueryView query={insights} subject="Class insights" allowPreview>
            {(data) =>
              data.misconceptions.length === 0 && data.students_with_attempts === 0 && !data.students_with_tutor_activity ? (
                <p className="text-sm text-ink-muted" data-testid="no-practice-evidence">
                  No tutor or practice evidence has been recorded for this topic yet.
                </p>
              ) : data.misconceptions.length === 0 ? (
                <p className="text-sm text-ink-muted">
                  No recurring misconceptions have been recorded for this topic.
                </p>
              ) : (
                <ul className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                  {[...data.misconceptions]
                    .sort((a, b) => b.occurrences - a.occurrences)
                    .map((m) => {
                      const share = affectedShare(m.affected_student_ids.length, data.student_count);
                      return (
                        <li
                          key={m.misconception_id}
                          data-testid="class-misconception"
                          className="flex flex-col rounded-[22px] border border-brand-100 bg-white p-5"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <p className="font-medium text-ink">{m.label}</p>
                            <Badge tone="neutral">{m.occurrences}×</Badge>
                          </div>
                          {Boolean(m.tutor_occurrences) && (
                            <p className="mt-1 text-xs text-ink-muted">From tutor answers · {m.tutor_occurrences}</p>
                          )}
                          {conceptName(m.concept_id) && (
                            <p className="mt-1 text-xs text-ink-muted">Concept: {conceptName(m.concept_id)}</p>
                          )}
                          <div className="mt-4 flex items-center justify-between text-xs text-ink-muted">
                            <span>
                              {m.affected_student_ids.length} of {data.student_count} students
                            </span>
                            <span>{share}%</span>
                          </div>
                          <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-brand-100">
                            <div
                              className="h-full rounded-full bg-brand-600"
                              style={{ width: `${share}%` }}
                            />
                          </div>
                          <div className="mt-4 flex -space-x-2">
                            {m.affected_student_ids.map((id) => (
                              <span key={id} title={studentName(id)}>
                                <Avatar name={studentName(id)} seed={id} size="sm" />
                              </span>
                            ))}
                          </div>
                          {m.example && (
                            <p className="mt-4 text-xs text-ink-muted">
                              Example step:{" "}
                              <code className="rounded-md bg-white px-1.5 py-0.5 font-mono text-[12px] text-brand-800 ring-1 ring-brand-100">
                                {m.example.expression}
                              </code>
                            </p>
                          )}
                          <div className="mt-auto pt-5">
                            <ButtonLink
                              href={assignHref(topicId, m.affected_student_ids, m.misconception_id)}
                              variant="soft"
                              size="sm"
                              icon={<ClipboardCheck className="size-4" aria-hidden />}
                            >
                              Assign revision
                            </ButtonLink>
                          </div>
                        </li>
                      );
                    })}
                </ul>
              )
            }
          </QueryView>
        </div>
      </Card>

      <TeachingPracticeCard topicId={topicId} topicLabel={topicName(topicId)} concepts={concepts} insights={insights} />

      <div className={`grid grid-cols-1 gap-6 ${selected ? "lg:grid-cols-[1.4fr_1fr]" : ""}`}>
        <Card className="p-6">
          <CardHeader
            icon={<Users className="size-[18px]" aria-hidden />}
            title="Students"
            description="Select a student to see their attempts and evidence."
            action={
              <>
                {roster.status === "success" && roster.data.source === "dev" && (
                  <Badge tone="neutral">Seeded roster · P15 pending</Badge>
                )}
                {evidence.status === "success" && evidence.isSample && <SampleBadge />}
              </>
            }
          />
          <div className="mt-5">
            <QueryView query={roster} subject="Class roster">
              {() => (
                <>
                  {evidence.status === "error" && (
                    <div className="mb-4">
                      <QueryView query={evidence} subject="Student practice results" allowPreview compact>
                        {() => null}
                      </QueryView>
                    </div>
                  )}
                  <div
                    className="hidden grid-cols-[1.6fr_repeat(3,0.7fr)_2fr_24px] gap-3 px-3 pb-2 text-xs font-medium text-ink-soft md:grid"
                    aria-hidden
                  >
                    <span>Student</span>
                    <span>Attempts</span>
                    <span>Incorrect</span>
                    <span>Hints</span>
                    <span>Misconceptions</span>
                    <span />
                  </div>
                  <ul className="space-y-1.5">
                    {students.map((s) => {
                      const ev = evidenceMap?.[s.user_id] ?? null;
                      const active = s.user_id === selectedId;
                      const cell = (value: number | undefined) =>
                        evidence.status === "loading" ? (
                          <span className="inline-block h-3 w-6 rounded bg-brand-100 motion-safe:animate-pulse" />
                        ) : (
                          (value ?? "—")
                        );
                      return (
                        <li key={s.user_id}>
                          <button
                            type="button"
                            onClick={() => setSelectedId(active ? null : s.user_id)}
                            aria-expanded={active}
                            className={`grid w-full grid-cols-[1fr_auto] items-center gap-3 rounded-[18px] p-3 text-left text-sm transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 md:grid-cols-[1.6fr_repeat(3,0.7fr)_2fr_24px] ${
                              active ? "bg-brand-50 ring-1 ring-brand-200" : "hover:bg-brand-50/60"
                            }`}
                          >
                            <span className="flex min-w-0 items-center gap-3">
                              <Avatar name={s.display_name} seed={s.user_id} />
                              <span className="truncate font-medium text-ink">{shortName(s.display_name)}</span>
                            </span>
                            <span className="hidden text-ink md:block">{cell(ev?.attempts_count)}</span>
                            <span className="hidden text-ink md:block">{cell(ev?.incorrect_steps)}</span>
                            <span className="hidden text-ink md:block">{cell(ev?.hints_used)}</span>
                            <span className="col-span-2 row-start-2 flex flex-wrap gap-1.5 md:col-span-1 md:row-start-auto">
                              {ev?.misconceptions.length ? (
                                ev.misconceptions.map((m) => <Badge key={m.misconception_id}>{m.label}</Badge>)
                              ) : (
                                <span className="text-xs text-ink-muted">
                                  {!ev ? "—" : ev.attempts_count === 0 ? "No attempts yet" : "None detected"}
                                </span>
                              )}
                            </span>
                            <span className="text-xs text-ink-muted md:hidden">
                              {ev ? `${ev.attempts_count} attempts · ${ev.incorrect_steps} incorrect · ${ev.hints_used} hints` : ""}
                            </span>
                            <ChevronRight
                              className={`hidden size-4 text-ink-soft transition md:block ${active ? "rotate-90 text-brand-600" : ""}`}
                              aria-hidden
                            />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
            </QueryView>
          </div>
        </Card>

        {selected && (
          <Card className="p-6 lg:sticky lg:top-24 lg:self-start">
            <StudentDetail
              key={`${selected.user_id}:${topicId}`}
              student={selected}
              topicId={topicId}
              evidence={evidenceMap?.[selected.user_id] ?? null}
              questions={questions.status === "success" ? questions.data.questions : []}
              misconceptionLabel={misconceptionLabel}
              onClose={() => setSelectedId(null)}
            />
          </Card>
        )}
      </div>
    </div>
  );
}
