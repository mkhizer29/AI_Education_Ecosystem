"use client";

import { type FormEvent, useId, useState } from "react";

import type { RecordingLessonPlan } from "@/lib/api/types";
import { ApiNotice } from "../components/api-notice";
import { Button } from "../components/button";
import { describedBy, Field, inputClass } from "../components/field";
import { getTopic, updateLessonPlan } from "../lib/teacher-api";
import { useTeacherWorkspace } from "../lib/teacher-context";
import { useApiMutation } from "../lib/use-api-mutation";
import { useApiQuery } from "../lib/use-api-query";
import { draftFromPlan, MAX_PLAN, planBody, planProblem } from "./coverage-state";

/** Choose curriculum objectives and/or write your own for one lesson. */
export function PlanEditor({
  plan,
  topicId,
  onSaved,
  onCancel,
}: {
  plan: RecordingLessonPlan;
  topicId: string | null;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const { teacherId, topicName } = useTeacherWorkspace();
  const id = useId();
  const [draft, setDraft] = useState(() => draftFromPlan(plan));
  const [submitted, setSubmitted] = useState(false);
  const topic = useApiQuery(topicId ? `topic:${topicId}` : null, () => getTopic(topicId as string));
  const save = useApiMutation(updateLessonPlan);
  const pending = save.state.status === "pending";

  const offered = topic.status === "success" ? topic.data.objectives : [];
  // Saved objectives from another topic stay visible so they can be kept or removed.
  const others = plan.objectives.filter(
    (o) => o.objective_id && !offered.some((x) => x.objective_id === o.objective_id),
  );
  const choices = [
    ...offered.map((o) => ({ id: o.objective_id, text: o.description })),
    ...others.map((o) => ({ id: o.objective_id as string, text: o.text })),
  ];
  const problem = submitted ? planProblem(draft) : null;

  async function submit(objectives: ReturnType<typeof planBody>) {
    const result = await save.run(plan.recording_id, { teacher_id: teacherId, objectives });
    if (result.status === "success") onSaved();
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    if (!planProblem(draft)) void submit(planBody(draft));
  }

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-5 rounded-[22px] border border-brand-200 bg-paper p-5" data-testid="plan-editor">
      <fieldset disabled={pending} className="min-w-0 space-y-5">
        {choices.length > 0 && (
          <fieldset className="min-w-0">
            <legend className="text-sm font-medium text-ink">Curriculum objectives{topicId && ` · ${topicName(topicId)}`}</legend>
            <ul className="mt-2 space-y-2">
              {choices.map((o) => (
                <li key={o.id}>
                  <label className="flex items-start gap-3 rounded-xl border border-line bg-white p-3 text-sm text-ink">
                    <input
                      type="checkbox"
                      className="mt-0.5 size-4 shrink-0 accent-brand-600"
                      checked={draft.objectiveIds.includes(o.id)}
                      onChange={(e) =>
                        setDraft((d) => ({
                          ...d,
                          objectiveIds: e.target.checked
                            ? [...d.objectiveIds, o.id]
                            : d.objectiveIds.filter((x) => x !== o.id),
                        }))
                      }
                    />
                    <span className="min-w-0 break-words">{o.text}</span>
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
        )}
        <Field
          label="Your own objectives"
          htmlFor={`${id}-own`}
          hint={`One per line, in English, with the key words you use in class. At most ${MAX_PLAN} in total.`}
          error={problem ?? undefined}
        >
          <textarea
            id={`${id}-own`}
            rows={4}
            value={draft.own}
            onChange={(e) => setDraft((d) => ({ ...d, own: e.target.value }))}
            placeholder="e.g. Write a validation loop in pseudocode"
            aria-invalid={Boolean(problem)}
            aria-describedby={describedBy(`${id}-own`, problem ?? undefined, "hint")}
            className={inputClass}
          />
        </Field>
      </fieldset>
      {save.state.status === "error" && <ApiNotice problem={save.state.problem} subject="Saving the plan" compact />}
      <div className="flex flex-wrap justify-end gap-2">
        {plan.source === "teacher" && (
          <Button variant="ghost" size="sm" disabled={pending} onClick={() => void submit([])} className="mr-auto">
            Use the topic&apos;s objectives
          </Button>
        )}
        <Button variant="ghost" size="sm" disabled={pending} onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" size="sm" loading={pending}>
          Save plan
        </Button>
      </div>
    </form>
  );
}
