"use client";

import { ClipboardList, FileText, Send, Sparkles } from "lucide-react";
import { useEffect, useState } from "react";

import type { PaperAssignment, PaperAssignmentReview } from "@/lib/api/types";
import { Avatar } from "../components/avatar";
import { Badge } from "../components/badge";
import { Button, ButtonLink } from "../components/button";
import { Card, CardHeader } from "../components/card";
import { EmptyState } from "../components/empty-state";
import { PageHeader } from "../components/page-header";
import { QueryView } from "../components/query-view";
import { formatDate, shortName } from "../lib/format";
import {
  createPaperAssignments,
  createPaperRemediation,
  getClassRoster,
  getPaper,
  getPaperAssignmentReview,
  listPaperAssignments,
  listPublishedPapers,
} from "../lib/teacher-api";
import { useTeacherWorkspace } from "../lib/teacher-context";
import { useApiMutation } from "../lib/use-api-mutation";
import { useApiQuery } from "../lib/use-api-query";

type PaperMode = PaperAssignment["mode"];

const STATUS: Record<PaperAssignment["status"], { label: string; tone: "brand" | "info" | "success" }> = {
  assigned: { label: "Assigned", tone: "brand" },
  in_progress: { label: "In progress", tone: "info" },
  submitted: { label: "Submitted", tone: "success" },
};

/**
 * Past-paper assignments (E07): assign a published paper, or some of its questions, to students
 * in the class; follow each attempt; open a student's work (answers, step checks, hints, marks and
 * weaknesses) and set targeted revision practice from it.
 */
export function PaperAssignmentsView() {
  const { teacherId, classId } = useTeacherWorkspace();
  const assignments = useApiQuery(`paper-assignments:${teacherId}`, () => listPaperAssignments(teacherId));
  const roster = useApiQuery(`roster:${classId}`, () => getClassRoster(classId));
  const students = roster.status === "success" ? roster.data.roster.students : [];
  const studentName = (id: string) => students.find((s) => s.user_id === id)?.display_name ?? id;
  const [open, setOpen] = useState<string | null>(null);

  return (
    <div className="space-y-7">
      <PageHeader
        eyebrow="Past papers"
        title="Past-paper assignments"
        description="Set a paper, or just some of its questions, as guided practice or a timed exam. See each student's working, the hints they used and their marks, then set revision on what they got wrong."
      />
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1fr_1.2fr]">
        <AssignPaperForm teacherId={teacherId} classId={classId} students={students} onCreated={assignments.reload} />
        <Card className="p-6">
          <CardHeader
            icon={<ClipboardList className="size-[18px]" aria-hidden />}
            title="Assigned papers"
            description="Each student's attempt, as it happens."
          />
          <div className="mt-5">
            <QueryView query={assignments} subject="Paper assignments">
              {(data) =>
                data.assignments.length === 0 ? (
                  <EmptyState
                    icon={<FileText className="size-5" aria-hidden />}
                    title="No papers assigned yet"
                    description="Papers you assign appear here with each student's progress."
                  />
                ) : (
                  <ul className="space-y-3">
                    {data.assignments.map((a) => (
                      <li key={a.assignment_id} className="rounded-[20px] border border-brand-100 p-4">
                        <div className="flex items-center justify-between gap-3">
                          <span className="flex min-w-0 items-center gap-2.5">
                            <Avatar name={studentName(a.student_id)} seed={a.student_id} size="sm" />
                            <span className="truncate text-sm font-medium text-ink">
                              {shortName(studentName(a.student_id))}
                            </span>
                          </span>
                          <Badge tone={STATUS[a.status].tone}>{STATUS[a.status].label}</Badge>
                        </div>
                        <p className="mt-2 text-sm text-ink">
                          {a.paper_title} · {a.paper_series} ·{" "}
                          {a.whole_paper ? "whole paper" : `Q${a.question_numbers.join(", Q")}`} ·{" "}
                          {a.mode === "exam" ? "timed exam" : "guided"}
                        </p>
                        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted">
                          <span>
                            {a.score ? `Score ${a.score.awarded} / ${a.score.marked}` : "Not marked yet"}
                            {a.score?.needs_review ? ` · ${a.score.needs_review} to check` : ""} · set{" "}
                            {formatDate(a.created_at)}
                          </span>
                          {a.status === "submitted" && (
                            <Button
                              size="sm"
                              variant={open === a.assignment_id ? "soft" : "secondary"}
                              onClick={() => setOpen(open === a.assignment_id ? null : a.assignment_id)}
                              aria-expanded={open === a.assignment_id}
                            >
                              {open === a.assignment_id ? "Hide work" : "View work"}
                            </Button>
                          )}
                        </div>
                        {open === a.assignment_id && (
                          <AssignmentReview
                            assignmentId={a.assignment_id}
                            teacherId={teacherId}
                            onChanged={assignments.reload}
                          />
                        )}
                      </li>
                    ))}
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

function AssignPaperForm({
  teacherId,
  classId,
  students,
  onCreated,
}: {
  teacherId: string;
  classId: string;
  students: { user_id: string; display_name: string }[];
  onCreated: () => void;
}) {
  const papers = useApiQuery("published-papers", listPublishedPapers);
  const [paperId, setPaperId] = useState("");
  const chosenPaper = paperId || (papers.status === "success" ? (papers.data.papers[0]?.paper_id ?? "") : "");
  const paper = useApiQuery(chosenPaper ? `paper:${chosenPaper}` : null, () => getPaper(chosenPaper));
  const [questions, setQuestions] = useState<string[]>([]);
  const [mode, setMode] = useState<PaperMode>("guided");
  const [hints, setHints] = useState(true);
  const [checking, setChecking] = useState(true);
  const [picked, setPicked] = useState<string[] | null>(null);
  const [note, setNote] = useState("");
  const create = useApiMutation(createPaperAssignments);
  const studentIds = picked ?? students.map((s) => s.user_id);
  const detail = paper.status === "success" ? paper.data : null;
  const examAllowed = Boolean(detail?.duration_minutes);
  const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

  const submit = async () => {
    const result = await create.run({
      teacher_id: teacherId,
      class_id: classId,
      student_ids: studentIds,
      paper_id: chosenPaper,
      paper_question_ids: mode === "exam" ? [] : questions,
      mode,
      settings: mode === "guided" ? { hints_allowed: hints, instant_feedback: checking } : null,
      note: note.trim() || null,
    });
    if (result.status === "success") {
      setNote("");
      onCreated();
    }
  };

  return (
    <Card className="p-6 xl:self-start">
      <CardHeader
        icon={<Send className="size-[18px]" aria-hidden />}
        title="Assign a past paper"
        description="Only published papers, with their rights cleared, can be set."
      />
      <div className="mt-5 space-y-4 text-sm">
        <label className="block">
          <span className="font-medium text-ink">Paper</span>
          <select
            value={chosenPaper}
            onChange={(e) => {
              setPaperId(e.target.value);
              setQuestions([]);
            }}
            className="mt-1 w-full rounded-xl border border-line bg-white px-3 py-2"
          >
            {papers.status === "success" &&
              papers.data.papers.map((p) => (
                <option key={p.paper_id} value={p.paper_id}>
                  {p.title} · {p.series}
                </option>
              ))}
          </select>
        </label>

        <fieldset>
          <legend className="font-medium text-ink">Set as</legend>
          <div className="mt-1 flex flex-wrap gap-4">
            <label className="flex items-center gap-2">
              <input type="radio" name="paper-mode" checked={mode === "guided"} onChange={() => setMode("guided")} />
              Guided practice
            </label>
            <label className={`flex items-center gap-2 ${examAllowed ? "" : "opacity-50"}`}>
              <input
                type="radio"
                name="paper-mode"
                checked={mode === "exam"}
                disabled={!examAllowed}
                onChange={() => setMode("exam")}
              />
              Timed exam{detail?.duration_minutes ? ` (${detail.duration_minutes} min, whole paper)` : ""}
            </label>
          </div>
        </fieldset>

        {mode === "guided" && detail && (
          <>
            <fieldset>
              <legend className="font-medium text-ink">Questions (none ticked = whole paper)</legend>
              <div className="mt-1 flex flex-wrap gap-3">
                {detail.questions.map((q) => (
                  <label key={q.paper_question_id} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={questions.includes(q.paper_question_id)}
                      onChange={() => setQuestions(toggle(questions, q.paper_question_id))}
                    />
                    Q{q.number} ({q.marks})
                  </label>
                ))}
              </div>
            </fieldset>
            <div className="flex flex-wrap gap-4">
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={hints} onChange={(e) => setHints(e.target.checked)} />
                Hints
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={checking} onChange={(e) => setChecking(e.target.checked)} />
                Check working as they go
              </label>
            </div>
          </>
        )}

        <fieldset>
          <legend className="font-medium text-ink">Students</legend>
          <div className="mt-1 flex flex-wrap gap-3">
            {students.map((s) => (
              <label key={s.user_id} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={studentIds.includes(s.user_id)}
                  onChange={() => setPicked(toggle(studentIds, s.user_id))}
                />
                {shortName(s.display_name)}
              </label>
            ))}
          </div>
        </fieldset>

        <label className="block">
          <span className="font-medium text-ink">Note for students (optional)</span>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={1000}
            rows={2}
            className="mt-1 w-full rounded-xl border border-line bg-white px-3 py-2"
          />
        </label>

        <Button
          onClick={() => void submit()}
          loading={create.state.status === "pending"}
          disabled={!chosenPaper || studentIds.length === 0}
        >
          Assign paper
        </Button>
        {create.state.status === "success" && (
          <p role="status" className="text-emerald-700">
            Assigned to {create.state.data.assignments.length}{" "}
            {create.state.data.assignments.length === 1 ? "student" : "students"}.
          </p>
        )}
        {create.state.status === "error" && (
          <p role="alert" className="text-rose-700">
            {create.state.problem.message}
          </p>
        )}
      </div>
    </Card>
  );
}

const VERDICT_ICON: Record<string, string> = { correct: "✓", incorrect: "✗", uncertain: "?", unsupported: "?" };

function AssignmentReview({
  assignmentId,
  teacherId,
  onChanged,
}: {
  assignmentId: string;
  teacherId: string;
  onChanged: () => void;
}) {
  const review = useApiQuery(`paper-review:${assignmentId}`, () => getPaperAssignmentReview(assignmentId, teacherId));
  const remediate = useApiMutation(createPaperRemediation);
  // Opening the work marks it (once submitted): refresh the list so it shows the score.
  const loaded = review.status === "success";
  useEffect(() => {
    if (loaded) onChanged();
  }, [loaded, onChanged]);
  return (
    <div className="mt-4 border-t border-brand-100 pt-4">
      <QueryView query={review} subject="Student work">
        {(data: PaperAssignmentReview) => (
          <div className="space-y-4 text-sm">
            {data.questions.map((q) => (
              <section
                key={q.paper_question_id}
                aria-label={`Question ${q.question_number} work`}
                className="rounded-2xl bg-brand-50/50 p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <p className="font-semibold text-ink">Question {q.question_number}</p>
                  <span className="text-xs text-ink-muted">
                    {q.marking?.awarded != null
                      ? `${q.marking.awarded} / ${q.max_marks}`
                      : q.marking?.provisional != null
                        ? `${q.marking.provisional} / ${q.max_marks} provisional`
                        : `– / ${q.max_marks}`}
                  </span>
                </div>
                {q.marking?.review_reason && <p className="mt-1 text-xs text-amber-700">{q.marking.review_reason}</p>}
                {q.answer ? (
                  <pre className="mt-2 rounded-xl bg-white p-2 font-mono text-xs whitespace-pre-wrap">{q.answer}</pre>
                ) : (
                  <p className="mt-2 text-xs text-ink-muted">No typed answer.</p>
                )}
                {q.analysis && (
                  <ol className="mt-2 space-y-1 text-xs" aria-label="Step check">
                    {(q.analysis.steps ?? []).map((s) => (
                      <li key={s.index}>
                        <span aria-hidden>{VERDICT_ICON[s.verdict] ?? "?"}</span> <code>{s.text}</code>
                        {s.misconception && <Badge className="ml-2" tone="danger">{s.misconception.label}</Badge>}
                      </li>
                    ))}
                  </ol>
                )}
                {(q.hints ?? []).length > 0 && (
                  <details className="mt-2 text-xs">
                    <summary className="cursor-pointer text-ink-muted">
                      {(q.hints ?? []).length} {(q.hints ?? []).length === 1 ? "hint" : "hints"} shown
                    </summary>
                    <ul className="mt-1 list-disc space-y-1 pl-5">
                      {(q.hints ?? []).map((h) => (
                        <li key={h.hint_id}>{h.text}</li>
                      ))}
                    </ul>
                  </details>
                )}
              </section>
            ))}

            <div>
              <p className="font-semibold text-ink">Weaknesses</p>
              {(data.weaknesses ?? []).length ? (
                <ul className="mt-1 flex flex-wrap gap-2">
                  {(data.weaknesses ?? []).map((w) => (
                    <li key={w.misconception_id}>
                      <Badge tone="danger">
                        {w.label} · Q{w.question_numbers.join(", Q")} · ×{w.occurrences}
                      </Badge>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-xs text-ink-muted">No known mistakes were matched.</p>
              )}
              {(data.lost_marks_question_numbers ?? []).length > 0 && (
                <p className="mt-1 text-xs text-ink-muted">
                  Marks lost on Q{(data.lost_marks_question_numbers ?? []).join(", Q")}.
                </p>
              )}
            </div>

            {(data.remediation_assignment_ids ?? []).length > 0 || remediate.state.status === "success" ? (
              <p role="status" className="flex flex-wrap items-center gap-2 text-emerald-700">
                Revision practice set.
                <ButtonLink href="/teacher/assignments" size="sm" variant="ghost">
                  See revision assignments
                </ButtonLink>
              </p>
            ) : (
              <Button
                size="sm"
                variant="sun"
                icon={<Sparkles className="size-4" aria-hidden />}
                loading={remediate.state.status === "pending"}
                disabled={(data.suggested_question_ids ?? []).length === 0}
                onClick={async () => {
                  const result = await remediate.run(assignmentId, teacherId);
                  if (result.status === "success") {
                    review.reload();
                    onChanged();
                  }
                }}
              >
                Set revision practice ({(data.suggested_question_ids ?? []).length} questions)
              </Button>
            )}
            {remediate.state.status === "error" && (
              <p role="alert" className="text-rose-700">
                {remediate.state.problem.message}
              </p>
            )}
          </div>
        )}
      </QueryView>
    </div>
  );
}
