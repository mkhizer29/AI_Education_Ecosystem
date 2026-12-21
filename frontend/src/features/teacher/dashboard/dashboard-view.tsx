"use client";

import {
  ArrowRight,
  AudioLines,
  BookOpen,
  CircleCheck,
  ClipboardCheck,
  CloudUpload,
  Lightbulb,
  Sparkles,
  Users,
} from "lucide-react";
import Link from "next/link";

import { type ArtKind, ArtTile } from "@/components/brand-art";
import { type CSSProperties, useSyncExternalStore } from "react";

import { Badge, RecordingStatusBadge, SampleBadge } from "../components/badge";
import { ButtonLink } from "../components/button";
import { Card, CardHeader } from "../components/card";
import { EmptyState } from "../components/empty-state";
import { TeacherHeroArt } from "../components/illustrations";
import { QueryView } from "../components/query-view";
import { StatCard } from "../components/stat-card";
import { SAMPLE_ASSIGNMENTS, SAMPLE_CLASS_INSIGHTS } from "../demo/sample-data";
import { pendingLabel } from "../lib/api-problem";
import { formatDate, shortName } from "../lib/format";
import {
  getClassInsights,
  getClassRoster,
  getSummary,
  listTeacherAssignments,
} from "../lib/teacher-api";
import { useTeacherWorkspace } from "../lib/teacher-context";
import { type Query, useApiQuery } from "../lib/use-api-query";
import { useRecordings } from "../recordings/use-recordings";

const noopSubscribe = () => () => {};

/** Time-of-day greeting computed in the browser only (avoids a server/client mismatch). */
function useGreeting(): string {
  const hour = useSyncExternalStore(noopSubscribe, () => new Date().getHours(), () => null);
  if (hour === null) return "Welcome back";
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

/** Footnote for a stat that depends on a not-yet-implemented endpoint. */
function statFootnote<T>(query: Query<T>, ok: string) {
  if (query.status === "error") {
    return query.problem.kind === "not_implemented" ? pendingLabel(query.problem) : query.problem.title;
  }
  if (query.status === "success" && query.isSample) return <SampleBadge />;
  return ok;
}

export function DashboardView() {
  const greeting = useGreeting();
  const { teacher, teacherId, classId, topicId, topicName } = useTeacherWorkspace();
  const recordings = useRecordings();
  const roster = useApiQuery(`roster:${classId}`, () => getClassRoster(classId));
  const assignments = useApiQuery(`assignments:${teacherId}`, () => listTeacherAssignments(teacherId), {
    sample: SAMPLE_ASSIGNMENTS,
  });
  const insights = useApiQuery(`insights:${classId}:${topicId}`, () => getClassInsights(classId, topicId), {
    sample: SAMPLE_CLASS_INSIGHTS,
  });

  const recordingList = recordings.status === "success" ? recordings.data.recordings : null;
  const latestReady = recordingList?.find((r) => r.status === "ready") ?? null;
  const summary = useApiQuery(latestReady ? `summary:${latestReady.recording_id}` : null, () =>
    getSummary(latestReady!.recording_id),
  );

  const processed = recordingList?.filter((r) => r.status === "ready").length ?? null;
  const topicsCovered = recordingList
    ? new Set(recordingList.filter((r) => r.status === "ready" && r.topic_id).map((r) => r.topic_id)).size
    : null;
  const pending =
    assignments.status === "success"
      ? assignments.data.assignments.filter((a) => a.status !== "completed").length
      : null;
  const name = teacher ? shortName(teacher.display_name) : "Teacher";

  return (
    <div className="space-y-8">
      {/* Greeting */}
      <header className="brand-rise">
        <h1 className="font-display text-3xl font-extrabold tracking-tight text-ink sm:text-4xl">
          {greeting}, <span className="text-gradient">{name}</span>
        </h1>
        <p className="mt-1.5 text-[15px] text-ink-muted">Cambridge IGCSE Mathematics · {topicName(topicId)}</p>
      </header>

      {/* Hero */}
      <section
        className="brand-rise aurora rounded-[28px] px-6 py-9 shadow-lift sm:px-10 sm:py-11"
        style={{ "--delay": "60ms" } as CSSProperties}
      >
        <div className="relative flex flex-wrap items-center justify-between gap-8">
          <div className="max-w-lg">
            <p className="inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-[11px] font-bold tracking-[0.12em] text-sun-300 uppercase ring-1 ring-white/15 backdrop-blur">
              <span aria-hidden className="size-1.5 rounded-full bg-sun-300 motion-safe:animate-pulse" />
              Teacher workspace
            </p>
            <h2 className="mt-4 font-display text-4xl leading-[1.05] font-extrabold tracking-tight text-white sm:text-5xl">
              Your teaching, <span className="text-gradient-light">amplified.</span>
            </h2>
            <p className="mt-3 text-[15px] leading-relaxed text-white/75">
              Everything you need to review lessons, support students and plan what&apos;s next.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <ButtonLink href="/teacher/recordings/new" variant="sun" className="shine" icon={<CloudUpload className="size-4" aria-hidden />}>
                Upload lesson
              </ButtonLink>
              <Link
                href="/teacher/assistant"
                className="inline-flex h-11 items-center gap-2 rounded-full bg-white/5 px-5 text-sm font-semibold text-white ring-1 ring-white/25 backdrop-blur transition hover:bg-white/15 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sun-300"
              >
                <Sparkles className="size-4 text-sun-300" aria-hidden />
                Ask Virtual TA
              </Link>
            </div>
          </div>
          <TeacherHeroArt className="mx-auto hidden sm:block lg:mx-0 lg:mr-4" />
        </div>
      </section>

      {/* Stats */}
      <section aria-label="Summary" className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-5">
        <StatCard
          icon={<AudioLines className="size-5" aria-hidden />}
          label="Lesson recordings"
          loading={recordings.status === "loading"}
          value={recordingList?.length ?? null}
          footnote={statFootnote(recordings, "Uploaded lessons")}
        />
        <StatCard
          icon={<CircleCheck className="size-5" aria-hidden />}
          label="Processed"
          loading={recordings.status === "loading"}
          value={processed}
          footnote={statFootnote(recordings, "Ready to review")}
        />
        <StatCard
          icon={<Users className="size-5" aria-hidden />}
          label="Students in class"
          loading={roster.status === "loading"}
          value={roster.status === "success" ? roster.data.roster.students.length : null}
          footnote={
            roster.status === "success"
              ? roster.data.source === "dev"
                ? "Seeded roster (P15 pending)"
                : roster.data.roster.name
              : statFootnote(roster, "")
          }
        />
        <StatCard
          icon={<BookOpen className="size-5" aria-hidden />}
          label="Topics covered"
          loading={recordings.status === "loading"}
          value={topicsCovered}
          footnote={statFootnote(recordings, "In processed lessons")}
        />
        <StatCard
          icon={<ClipboardCheck className="size-5" aria-hidden />}
          label="Pending revision"
          loading={assignments.status === "loading"}
          value={pending}
          footnote={statFootnote(assignments, "Open revision tasks")}
        />
      </section>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1.35fr_1fr]">
        {/* Recent recordings */}
        <Card className="p-6">
          <CardHeader
            icon={<AudioLines className="size-[18px]" aria-hidden />}
            title="Recent recordings"
            description="Your latest uploaded lessons and their processing status."
            action={
              <>
                {recordings.status === "success" && recordings.isSample && <SampleBadge />}
                <ButtonLink href="/teacher/recordings" variant="ghost" size="sm">
                  View all <ArrowRight className="size-4" aria-hidden />
                </ButtonLink>
              </>
            }
          />
          <div className="mt-5">
            <QueryView query={recordings} subject="Lesson recordings" allowPreview>
              {(data) =>
                data.recordings.length === 0 ? (
                  <EmptyState
                    icon={<AudioLines className="size-5" aria-hidden />}
                    title="No recordings yet"
                    description="Upload a short lesson recording to get a transcript, summary and feedback."
                    action={<ButtonLink href="/teacher/recordings/new">Upload lesson</ButtonLink>}
                  />
                ) : (
                  <ul className="divide-y divide-line">
                    {data.recordings.slice(0, 4).map((r) => (
                      <li key={r.recording_id} className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3.5">
                        <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-brand-50 text-brand-600 ring-1 ring-brand-100">
                          <AudioLines className="size-5" aria-hidden />
                        </span>
                        {/* On phones the title takes the full row; status + action wrap below it. */}
                        <div className="min-w-0 flex-1 max-sm:basis-[calc(100%-3.75rem)]">
                          <p className="truncate text-[15px] font-medium text-ink">{r.title}</p>
                          <p className="truncate text-[13px] text-ink-muted">
                            {topicName(r.topic_id)} · {formatDate(r.created_at)}
                          </p>
                        </div>
                        <RecordingStatusBadge status={r.status} />
                        <ButtonLink
                          href={`/teacher/analysis?recording=${r.recording_id}`}
                          variant="secondary"
                          size="sm"
                          aria-label={`View details for ${r.title}`}
                        >
                          View
                        </ButtonLink>
                      </li>
                    ))}
                  </ul>
                )
              }
            </QueryView>
          </div>
        </Card>

        {/* Teaching insights */}
        <Card className="p-6">
          <CardHeader
            icon={<Lightbulb className="size-[18px]" aria-hidden />}
            title="Teaching insights"
            description="Concepts you covered and where students are struggling."
            action={
              ((insights.status === "success" && insights.isSample) ||
                (summary.status === "success" && summary.isSample)) && <SampleBadge />
            }
          />
          <div className="mt-5 space-y-6">
            <div>
              <h3 className="text-xs font-semibold tracking-[0.12em] text-ink-soft uppercase">
                Concepts covered in your latest lesson
              </h3>
              <div className="mt-3">
                {recordings.status === "success" && !latestReady ? (
                  <p className="text-sm text-ink-muted">No processed lesson yet.</p>
                ) : summary.status === "idle" ? (
                  <p className="text-sm text-ink-muted">Appears once your recordings are available.</p>
                ) : (
                  <QueryView query={summary} subject="Lesson summaries" allowPreview compact>
                    {(data) => (
                      <div className="flex flex-wrap gap-2">
                        {data.topics_covered.map((t) => (
                          <Badge key={t.label}>{t.label}</Badge>
                        ))}
                      </div>
                    )}
                  </QueryView>
                )}
              </div>
            </div>
            <div>
              <h3 className="text-xs font-semibold tracking-[0.12em] text-ink-soft uppercase">
                Student misconceptions
              </h3>
              <div className="mt-3">
                <QueryView query={insights} subject="Class insights" allowPreview compact>
                  {(data) =>
                    data.misconceptions.length === 0 ? (
                      <p className="text-sm text-ink-muted">No recurring mistakes detected yet.</p>
                    ) : (
                      <ul className="space-y-3">
                        {data.misconceptions.slice(0, 3).map((m) => {
                          const share = data.student_count
                            ? Math.round((m.affected_student_ids.length / data.student_count) * 100)
                            : 0;
                          return (
                            <li key={m.misconception_id}>
                              <div className="flex items-baseline justify-between gap-3 text-sm">
                                <span className="font-medium text-ink">{m.label}</span>
                                <span className="shrink-0 text-xs text-ink-muted">
                                  {m.affected_student_ids.length} of {data.student_count} students
                                </span>
                              </div>
                              <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-brand-100">
                                <div
                                  className="h-full rounded-full bg-gradient-to-r from-brand-400 to-brand-600"
                                  style={{ width: `${share}%` }}
                                />
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )
                  }
                </QueryView>
              </div>
            </div>
          </div>
        </Card>
      </div>

      {/* Quick actions */}
      <section aria-labelledby="quick-actions">
        <h2 id="quick-actions" className="font-display text-lg font-bold text-ink">
          Quick actions
        </h2>
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {(
            [
              { href: "/teacher/analysis", art: "notebook", title: "Lesson analysis", text: "Summaries, transcripts and feedback" },
              { href: "/teacher/assistant", art: "chat", title: "Virtual TA", text: "Ask about any lesson, with sources" },
              { href: "/teacher/insights", art: "chart", title: "Student insights", text: "Mistakes grouped by concept" },
              { href: "/teacher/assignments", art: "checklist", title: "Revision", text: "Assign targeted practice" },
            ] satisfies { href: string; art: ArtKind; title: string; text: string }[]
          ).map(({ href, art, title, text }, i) => (
            <Link
              key={href}
              href={href}
              className="group flex items-center gap-4 rounded-[22px] border border-line bg-white p-4 shadow-soft transition duration-200 hover:border-brand-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 motion-safe:hover:-translate-y-0.5"
            >
              <ArtTile kind={art} size={46} tilt={i % 2 ? 6 : -6} float={false} />
              <span className="min-w-0 flex-1">
                <span className="block font-semibold text-ink">{title}</span>
                <span className="block text-[13px] text-ink-muted">{text}</span>
              </span>
              <ArrowRight className="size-4 shrink-0 text-ink-soft transition group-hover:translate-x-0.5 group-hover:text-brand-600" aria-hidden />
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
