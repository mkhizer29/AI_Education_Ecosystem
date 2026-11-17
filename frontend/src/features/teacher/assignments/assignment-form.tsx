"use client";

import { BookOpenCheck, CircleCheck, ClipboardCheck, PenLine, Sparkles } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { type FormEvent, useState } from "react";

import type { AssignmentTarget, CreateRevisionAssignmentRequest } from "@/lib/api/types";
import { ApiNotice } from "../components/api-notice";
import { Avatar } from "../components/avatar";
import { Badge } from "../components/badge";
import { Button } from "../components/button";
import { Card, CardHeader } from "../components/card";
import { Field, inputClass, selectClass } from "../components/field";
import { QueryView } from "../components/query-view";
import { shortName } from "../lib/format";
import { createAssignments, getClassRoster, getTopicQuestions } from "../lib/teacher-api";
import { useTeacherWorkspace } from "../lib/teacher-context";
import { useApiMutation } from "../lib/use-api-mutation";
import { useApiQuery } from "../lib/use-api-query";

const NOTE_LIMIT = 1000;
type FormErrors = Partial<Record<"students" | "questions" | "lesson" | "note", string>>;

export function AssignmentForm({ onCreated }: { onCreated: () => void }) {
  const params = useSearchParams();
  const { teacherId, classId, topicId, setTopicId, topics, topic } = useTeacherWorkspace();
  const roster = useApiQuery(`roster:${classId}`, () => getClassRoster(classId));
  const questions = useApiQuery(`questions:${topicId}`, () => getTopicQuestions(topicId));

  // Prefill from links such as /teacher/assignments?students=a,b&misconception=misc_x
  const [studentIds, setStudentIds] = useState<string[]>(() =>
    (params.get("students") ?? "").split(",").filter((id) => id.startsWith("stu_")),
  );
  const [focus, setFocus] = useState<string>(() => params.get("misconception") ?? "");
  const [targetType, setTargetType] = useState<AssignmentTarget["type"]>("practice");
  const [questionIds, setQuestionIds] = useState<string[]>([]);
  const [lessonId, setLessonId] = useState<string>("");
  const [note, setNote] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const create = useApiMutation(createAssignments);

  const students = roster.status === "success" ? roster.data.roster.students : [];
  const lessons = topic.status === "success" ? topic.data.lessons : [];
  const misconceptions = topic.status === "success" ? topic.data.misconceptions : [];
  const effectiveLesson = lessonId || lessons[0]?.lesson_id || "";

  const request: CreateRevisionAssignmentRequest = {
    teacher_id: teacherId,
    class_id: classId,
    student_ids: studentIds,
    topic_id: topicId,
    target:
      targetType === "practice"
        ? { type: "practice", question_ids: questionIds, lesson_id: null }
        : { type: "lesson", question_ids: [], lesson_id: effectiveLesson || null },
    focus_misconception_id: focus || null,
    note: note.trim() ? note.trim() : null,
  };

  function validate(): FormErrors {
    const e: FormErrors = {};
    if (studentIds.length === 0) e.students = "Select at least one student.";
    if (targetType === "practice" && questionIds.length === 0) e.questions = "Choose at least one practice question.";
    if (targetType === "lesson" && !effectiveLesson) e.lesson = "Choose a revision lesson.";
    if (note.length > NOTE_LIMIT) e.note = `Keep instructions under ${NOTE_LIMIT} characters.`;
    return e;
  }
  const errors = submitted ? validate() : {};

  const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    if (Object.keys(validate()).length > 0) return;
    const result = await create.run(request);
    if (result.status === "success") onCreated();
  }

  if (create.state.status === "success") {
    const created = create.state.data.assignments;
    return (
      <Card className="p-8 text-center">
        <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-emerald-50 text-emerald-600">
          <CircleCheck className="size-7" aria-hidden />
        </span>
        <h2 className="mt-4 font-display text-2xl font-medium text-ink">
          {created.length} revision {created.length === 1 ? "assignment" : "assignments"} created
        </h2>
        <p className="mt-2 text-sm text-ink-muted">Students will see them in their workspace.</p>
        <Button
          className="mt-6"
          variant="secondary"
          onClick={() => {
            create.reset();
            setSubmitted(false);
            setStudentIds([]);
            setQuestionIds([]);
            setNote("");
          }}
        >
          Create another
        </Button>
      </Card>
    );
  }

  return (
    <Card className="p-6">
      <CardHeader
        icon={<ClipboardCheck className="size-[18px]" aria-hidden />}
        title="New revision assignment"
        description="Target practice or an AI revision lesson at a specific weakness."
      />
      <form onSubmit={onSubmit} noValidate className="mt-6 space-y-7">
        {/* 1. Students */}
        <fieldset aria-describedby={errors.students ? "students-error" : undefined}>
          <div className="flex items-center justify-between gap-2">
            <legend className="text-sm font-medium text-ink">
              1 · Students <span className="text-lilac-600" aria-hidden>*</span>
            </legend>
            {students.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  setStudentIds(studentIds.length === students.length ? [] : students.map((s) => s.user_id))
                }
                className="text-xs font-semibold text-lilac-700 hover:text-lilac-800"
              >
                {studentIds.length === students.length ? "Clear all" : "Select all"}
              </button>
            )}
          </div>
          <div className="mt-3">
            <QueryView query={roster} subject="Class roster" compact>
              {() => (
                <div className="flex flex-wrap gap-2">
                  {students.map((s) => {
                    const checked = studentIds.includes(s.user_id);
                    return (
                      <label
                        key={s.user_id}
                        className={`flex cursor-pointer items-center gap-2 rounded-full border py-1 pr-3.5 pl-1 text-sm transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-lilac-500 ${
                          checked ? "border-lilac-400 bg-lilac-100 text-lilac-800" : "border-lilac-100 bg-white text-ink hover:border-lilac-200"
                        }`}
                      >
                        <input
                          type="checkbox"
                          className="sr-only"
                          checked={checked}
                          onChange={() => setStudentIds((ids) => toggle(ids, s.user_id))}
                        />
                        <Avatar name={s.display_name} seed={s.user_id} size="sm" />
                        {shortName(s.display_name)}
                      </label>
                    );
                  })}
                </div>
              )}
            </QueryView>
          </div>
          {errors.students && (
            <p id="students-error" className="mt-2 text-[13px] font-medium text-rose-600">
              {errors.students}
            </p>
          )}
        </fieldset>

        {/* 2. Topic */}
        <Field label="2 · Topic" htmlFor="assignment-topic" required>
          <select
            id="assignment-topic"
            value={topicId}
            onChange={(e) => {
              setTopicId(e.target.value);
              setQuestionIds([]);
              setLessonId("");
              setFocus("");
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
        </Field>

        {/* 3. Target */}
        <fieldset>
          <legend className="text-sm font-medium text-ink">
            3 · Revision target <span className="text-lilac-600" aria-hidden>*</span>
          </legend>
          <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2" role="radiogroup">
            {(
              [
                { type: "practice", title: "Practice questions", text: "Exam-style questions with step checking and hints.", icon: PenLine },
                { type: "lesson", title: "AI revision lesson", text: "A guided lesson with the AI instructor.", icon: Sparkles },
              ] as const
            ).map(({ type, title, text, icon: Icon }) => {
              const active = targetType === type;
              return (
                <label
                  key={type}
                  className={`flex cursor-pointer gap-3 rounded-[20px] border p-4 transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-lilac-500 ${
                    active ? "border-lilac-400 bg-lilac-50 shadow-soft" : "border-lilac-100 hover:border-lilac-200"
                  }`}
                >
                  <input
                    type="radio"
                    name="target-type"
                    value={type}
                    checked={active}
                    onChange={() => setTargetType(type)}
                    className="sr-only"
                  />
                  <span className={`grid size-10 shrink-0 place-items-center rounded-xl ${active ? "bg-lilac-600 text-white" : "bg-lilac-100 text-lilac-600"}`}>
                    <Icon className="size-5" aria-hidden />
                  </span>
                  <span>
                    <span className="block text-sm font-medium text-ink">{title}</span>
                    <span className="block text-[13px] text-ink-muted">{text}</span>
                  </span>
                </label>
              );
            })}
          </div>

          <div className="mt-4">
            {targetType === "practice" ? (
              <QueryView query={questions} subject="Practice questions" compact>
                {(data) => (
                  <div aria-describedby={errors.questions ? "questions-error" : undefined} className="space-y-2">
                    {data.questions.map((q) => {
                      const checked = questionIds.includes(q.question_id);
                      return (
                        <label
                          key={q.question_id}
                          className={`flex cursor-pointer items-start gap-3 rounded-2xl border p-3.5 transition has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-lilac-500 ${
                            checked ? "border-lilac-300 bg-lilac-50" : "border-lilac-100 hover:border-lilac-200"
                          }`}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => setQuestionIds((ids) => toggle(ids, q.question_id))}
                            className="mt-1 size-4 accent-lilac-600"
                          />
                          <span className="min-w-0 flex-1">
                            <span className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-medium text-ink">{q.title}</span>
                              <Badge tone="neutral">{q.difficulty}</Badge>
                              <span className="text-xs text-ink-muted">{q.marks} marks</span>
                            </span>
                            <span className="mt-0.5 block text-[13px] text-ink-muted">{q.prompt}</span>
                          </span>
                        </label>
                      );
                    })}
                    {errors.questions && (
                      <p id="questions-error" className="text-[13px] font-medium text-rose-600">
                        {errors.questions}
                      </p>
                    )}
                  </div>
                )}
              </QueryView>
            ) : (
              <Field label="Lesson" htmlFor="assignment-lesson" error={errors.lesson}>
                <select
                  id="assignment-lesson"
                  value={effectiveLesson}
                  onChange={(e) => setLessonId(e.target.value)}
                  className={selectClass}
                >
                  {lessons.length === 0 && <option value="">No lessons for this topic</option>}
                  {lessons.map((l) => (
                    <option key={l.lesson_id} value={l.lesson_id}>
                      {l.title}
                    </option>
                  ))}
                </select>
              </Field>
            )}
          </div>
        </fieldset>

        {/* 4. Focus */}
        <Field
          label="4 · Focus misconception"
          htmlFor="assignment-focus"
          hint="Optional. The revision will concentrate on this mistake."
        >
          <select id="assignment-focus" value={focus} onChange={(e) => setFocus(e.target.value)} className={selectClass}>
            <option value="">No specific focus</option>
            {misconceptions.map((m) => (
              <option key={m.misconception_id} value={m.misconception_id}>
                {m.label}
              </option>
            ))}
          </select>
        </Field>

        {/* 5. Note */}
        <Field
          label="5 · Instructions for students"
          htmlFor="assignment-note"
          error={errors.note}
          aside={
            <span className={`text-xs ${note.length > NOTE_LIMIT ? "text-rose-600" : "text-ink-muted"}`}>
              {note.length}/{NOTE_LIMIT}
            </span>
          }
        >
          <textarea
            id="assignment-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={3}
            placeholder="e.g. Watch the signs when you add the equations."
            aria-invalid={Boolean(errors.note)}
            className={`${inputClass} resize-y`}
          />
        </Field>

        {create.state.status === "error" && (
          <ApiNotice problem={create.state.problem} subject="Creating revision assignments" compact />
        )}

        <div className="flex flex-col-reverse gap-3 border-t border-lilac-100 pt-5 sm:flex-row sm:items-center sm:justify-between">
          <details className="text-xs text-ink-muted">
            <summary className="cursor-pointer font-medium text-lilac-700 select-none">
              <BookOpenCheck className="mr-1 inline size-3.5" aria-hidden />
              View request payload
            </summary>
            <pre className="mt-2 max-h-56 overflow-auto rounded-2xl bg-ink p-3 text-[11px] leading-relaxed text-lilac-100">
              {JSON.stringify(request, null, 2)}
            </pre>
          </details>
          <Button type="submit" loading={create.state.status === "pending"} icon={<ClipboardCheck className="size-4" aria-hidden />}>
            Assign revision
          </Button>
        </div>
      </form>
    </Card>
  );
}
