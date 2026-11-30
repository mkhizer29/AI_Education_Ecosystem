"use client";

import { ClipboardList, PenLine, Sparkles } from "lucide-react";

import type { RevisionAssignment } from "@/lib/api/types";
import { Avatar } from "../components/avatar";
import { Badge, SampleBadge } from "../components/badge";
import { Card, CardHeader } from "../components/card";
import { EmptyState } from "../components/empty-state";
import { PageHeader } from "../components/page-header";
import { QueryView } from "../components/query-view";
import { SAMPLE_ASSIGNMENTS } from "../demo/sample-data";
import { formatDate, shortName } from "../lib/format";
import { getClassRoster, getTopicQuestions, listTeacherAssignments } from "../lib/teacher-api";
import { useTeacherWorkspace } from "../lib/teacher-context";
import { useApiQuery } from "../lib/use-api-query";
import { AssignmentForm } from "./assignment-form";

const STATUS: Record<RevisionAssignment["status"], { label: string; tone: "brand" | "info" | "success" }> = {
  assigned: { label: "Assigned", tone: "brand" },
  in_progress: { label: "In progress", tone: "info" },
  completed: { label: "Completed", tone: "success" },
};

export function AssignmentsView() {
  const { teacherId, classId, topicId, topic, topicName } = useTeacherWorkspace();
  const assignments = useApiQuery(`assignments:${teacherId}`, () => listTeacherAssignments(teacherId), {
    sample: SAMPLE_ASSIGNMENTS,
  });
  const roster = useApiQuery(`roster:${classId}`, () => getClassRoster(classId));
  const questions = useApiQuery(`questions:${topicId}`, () => getTopicQuestions(topicId));

  const students = roster.status === "success" ? roster.data.roster.students : [];
  const lessons = topic.status === "success" ? topic.data.lessons : [];
  const misconceptions = topic.status === "success" ? topic.data.misconceptions : [];
  const questionList = questions.status === "success" ? questions.data.questions : [];
  const studentName = (id: string) => {
    const s = students.find((x) => x.user_id === id);
    return s ? s.display_name : id;
  };

  return (
    <div className="space-y-7">
      <PageHeader
        eyebrow="Revision assignments"
        title="Targeted revision"
        description="Turn detected weaknesses into practice or AI-guided revision lessons. You stay in control of every assignment."
      />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1.25fr_1fr]">
        <AssignmentForm onCreated={assignments.reload} />

        <Card className="p-6 xl:sticky xl:top-24 xl:self-start">
          <CardHeader
            icon={<ClipboardList className="size-[18px]" aria-hidden />}
            title="Assigned so far"
            description="Revision you have set for this class."
            action={assignments.status === "success" && assignments.isSample && <SampleBadge />}
          />
          <div className="mt-5">
            <QueryView query={assignments} subject="Assignment tracking" allowPreview>
              {(data) =>
                data.assignments.length === 0 ? (
                  <EmptyState
                    icon={<ClipboardList className="size-5" aria-hidden />}
                    title="No assignments yet"
                    description="Assignments you create will appear here with their progress."
                  />
                ) : (
                  <ul className="space-y-3">
                    {data.assignments.map((a) => {
                      const name = studentName(a.student_id);
                      const questionIds = a.target.question_ids ?? [];
                      const target =
                        a.target.type === "practice"
                          ? `${questionIds.length} practice ${questionIds.length === 1 ? "question" : "questions"}`
                          : (lessons.find((l) => l.lesson_id === a.target.lesson_id)?.title ?? "Guided revision lesson");
                      const focus = misconceptions.find((m) => m.misconception_id === a.focus_misconception_id)?.label;
                      return (
                        <li key={a.assignment_id} className="rounded-xl border border-brand-100 p-4">
                          <div className="flex items-center justify-between gap-3">
                            <span className="flex min-w-0 items-center gap-2.5">
                              <Avatar name={name} seed={a.student_id} size="sm" />
                              <span className="truncate text-sm font-medium text-ink">{shortName(name)}</span>
                            </span>
                            <Badge tone={STATUS[a.status].tone}>{STATUS[a.status].label}</Badge>
                          </div>
                          <p className="mt-3 flex items-center gap-2 text-sm text-ink">
                            {a.target.type === "practice" ? (
                              <PenLine className="size-4 text-brand-600" aria-hidden />
                            ) : (
                              <Sparkles className="size-4 text-brand-600" aria-hidden />
                            )}
                            {target}
                          </p>
                          {a.target.type === "practice" && questionList.length > 0 && (
                            <p className="mt-1 text-xs text-ink-muted">
                              {questionIds
                                .map((id) => questionList.find((q) => q.question_id === id)?.title ?? id)
                                .join(" · ")}
                            </p>
                          )}
                          <div className="mt-3 flex flex-wrap items-center gap-2 text-xs text-ink-muted">
                            {focus && <Badge>{focus}</Badge>}
                            <span>
                              {topicName(a.topic_id)} · {formatDate(a.created_at)}
                            </span>
                          </div>
                          {a.note && <p className="mt-3 rounded-xl bg-brand-50 p-3 text-[13px] text-ink-muted">“{a.note}”</p>}
                        </li>
                      );
                    })}
                  </ul>
                )
              }
            </QueryView>
          </div>
        </Card>
      </div>
    </div>
  );
}
