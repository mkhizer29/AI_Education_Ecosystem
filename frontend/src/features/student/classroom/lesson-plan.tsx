"use client";

import { useEffect, useRef, useState } from "react";

import { api, unwrap } from "@/lib/api/client";
import type { LessonPlan, LessonPlanStep } from "@/lib/api/types";

/**
 * "Lesson plan": what this lesson will teach, every part with its explain → example → check
 * steps ticked off as they happen, and where the lesson carries on. Read from the session's own
 * state (refreshed while open, as the lesson moves on), so it is always what the tutor will do.
 */
export function LessonPlanButton({
  sessionId,
  version,
  initial,
}: {
  sessionId: string;
  /** Changes whenever the lesson moves on (e.g. the number of messages). */
  version: number;
  initial: LessonPlan | null;
}) {
  const [open, setOpen] = useState(false);
  const [plan, setPlan] = useState<LessonPlan | null>(initial);
  const [problem, setProblem] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    let live = true;
    unwrap(api.GET("/api/v1/instructor/sessions/{session_id}/tutor", { params: { path: { session_id: sessionId } } }))
      .then((state) => {
        if (!live) return;
        setPlan(state.plan ?? null);
        setProblem(false);
      })
      .catch(() => live && setProblem(true));
    return () => {
      live = false;
    };
  }, [open, sessionId, version]);

  // Escape or a click elsewhere closes it.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const onDown = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onDown);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onDown);
    };
  }, [open]);

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-controls="lesson-plan"
        onClick={() => setOpen(!open)}
        className="rounded-md px-2 py-1 text-[13px] font-medium text-muted hover:bg-border/50 hover:text-foreground focus-visible:outline-2 focus-visible:outline-accent"
      >
        Lesson plan
      </button>
      {open && (
        <section
          id="lesson-plan"
          role="dialog"
          aria-label="Lesson plan"
          className="absolute top-full right-0 z-40 mt-1 max-h-[min(36rem,80dvh)] w-[min(24rem,92vw)] overflow-y-auto rounded-xl border border-border bg-surface p-4 shadow-lift"
        >
          {plan ? <PlanView plan={plan} /> : <p className="text-sm text-muted">{problem ? "The plan couldn't be loaded. Try again in a moment." : "Loading the plan…"}</p>}
          {plan && problem && <p className="mt-2 text-xs text-muted">Showing the last plan seen; it couldn&apos;t be refreshed.</p>}
        </section>
      )}
    </div>
  );
}

const MARK: Record<string, string> = { done: "✓", current: "●", upcoming: "○", skipped: "–" };
const PHASE: Record<string, string> = { explain: "Explain", demonstrate: "Example", check: "Check" };

export function PlanView({ plan }: { plan: LessonPlan }) {
  return (
    <div className="space-y-4 text-sm">
      <div>
        <h2 className="font-semibold">Your lesson plan</h2>
        <p className="mt-0.5 text-[13px] text-muted" data-testid="plan-resume">
          {plan.resume_at}
        </p>
      </div>
      {plan.objectives && plan.objectives.length > 0 && (
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted">By the end you can</p>
          <ul className="mt-1.5 space-y-1.5">
            {plan.objectives.map((o) => (
              <li key={o.objective_id ?? o.description} className="flex gap-2 leading-snug">
                <span aria-hidden className={o.focus ? "text-sun-600" : "text-muted"}>
                  {o.focus ? "★" : "•"}
                </span>
                <span>
                  {o.description}
                  {o.focus && <span className="ml-1.5 rounded bg-sun-100 px-1.5 py-px text-[11px] font-semibold text-sun-900 dark:bg-sun-900/40 dark:text-sun-100">Today&apos;s focus</span>}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <ol className="space-y-0" aria-label="Parts of the lesson">
        {plan.steps.map((step, i) => (
          <Step key={`${step.kind}-${step.unit_id ?? i}`} step={step} last={i === plan.steps.length - 1} />
        ))}
      </ol>
      {plan.fallback_reason && (
        <p className="rounded-md bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
          Built from the curriculum because {plan.fallback_reason}.
        </p>
      )}
    </div>
  );
}

function Step({ step, last }: { step: LessonPlanStep; last: boolean }) {
  const current = step.status === "current";
  return (
    <li aria-current={current ? "step" : undefined} className="grid grid-cols-[1.5rem_1fr] gap-x-2">
      <span className="flex flex-col items-center">
        <span
          aria-hidden
          className={`grid size-6 place-items-center rounded-full text-xs font-bold ${
            step.status === "done"
              ? "bg-accent text-white dark:text-[#151412]"
              : current
                ? "border-2 border-accent text-accent"
                : "border border-border text-muted"
          }`}
        >
          {MARK[step.status]}
        </span>
        {!last && <span aria-hidden className={`w-px flex-1 ${step.status === "done" ? "bg-accent/50" : "bg-border"}`} />}
      </span>
      <div className={`pb-3 ${step.status === "upcoming" ? "text-muted" : ""}`}>
        <p className={current ? "font-semibold" : "font-medium"}>
          <span className="sr-only">{step.status}: </span>
          {step.title}
        </p>
        {step.goal && <p className="text-[13px] leading-snug text-muted">{step.goal}</p>}
        {step.phases && step.phases.length > 0 && (
          <p className="mt-1 flex flex-wrap gap-1.5 text-[12px]">
            {step.phases.map((p) => (
              <span
                key={p.phase}
                className={`rounded-full px-2 py-px ${
                  p.status === "done"
                    ? "bg-accent/12 text-foreground"
                    : p.status === "current"
                      ? "bg-sun-100 font-semibold text-sun-900 dark:bg-sun-900/40 dark:text-sun-100"
                      : "border border-border text-muted"
                } ${p.status === "skipped" ? "line-through" : ""}`}
              >
                {PHASE[p.phase]} {MARK[p.status]}
              </span>
            ))}
          </p>
        )}
      </div>
    </li>
  );
}
