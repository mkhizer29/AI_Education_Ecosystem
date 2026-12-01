"use client";

import type { ChatMessage } from "@/lib/api/types";

import { latestTurn } from "./tutor-turn";

const STAGES = [
  { id: "INTRO", label: "Intro" },
  { id: "EXPLAIN", label: "Explain" },
  { id: "DEMONSTRATE", label: "Example" },
  { id: "WAIT_FOR_ANSWER", label: "Your turn" },
  { id: "RECAP", label: "Recap" },
] as const;

/**
 * Where the student is in an adaptive lesson: "Part 2 of 6 · Eliminate by adding", the
 * Idea → Example → Your turn steps and how secure the current part looks. Hidden for
 * chat-mode sessions (no tutor data).
 */
export function TutorProgress({
  messages,
  presenting = false,
  compact = false,
}: {
  messages: ChatMessage[];
  presenting?: boolean;
  /** One line inside the classroom header. */
  compact?: boolean;
}) {
  const turn = latestTurn(messages);
  if (!turn || turn.unit_count === 0) return null;
  const done = turn.phase === "completed";
  // A pending question is saved before the browser finishes presenting its teaching beats.
  const savedState = turn.lesson_state ?? "WAIT_FOR_ANSWER";
  const state = presenting && savedState === "WAIT_FOR_ANSWER" ? "EXPLAIN" : savedState;
  const activeIndex = STAGES.findIndex((s) => s.id === state);
  const pct = Math.round(turn.mastery * 100);

  return (
    <div
      className={`flex items-center gap-x-5 text-sm ${
        compact ? "min-w-0 max-md:order-last max-md:w-full" : "flex-wrap gap-y-2 border-y border-border py-2.5"
      }`}
    >
      <p className={compact ? "min-w-0 truncate" : "min-w-0"}>
        <span className="text-muted">
          {done ? "Lesson complete" : `Part ${turn.unit_index + 1} of ${turn.unit_count}`}
        </span>
        {!done && turn.unit_title && <span className="ml-2 font-semibold">{turn.unit_title}</span>}
      </p>
      {!done && (
        <ol className={`flex items-center gap-1 text-[13px] ${compact ? "max-[1700px]:hidden" : ""}`} aria-label="Steps in this part">
          {STAGES.map((s, i) => (
            <li key={s.id} className="flex items-center gap-1">
              {i > 0 && <span aria-hidden className="text-border">—</span>}
              <span
                aria-current={i === activeIndex ? "step" : undefined}
                className={
                  i === activeIndex
                    ? "font-semibold text-foreground underline decoration-sun-400 decoration-2 underline-offset-4"
                    : i < activeIndex
                      ? "text-muted line-through decoration-border"
                      : "text-muted"
                }
              >
                {s.label}
              </span>
            </li>
          ))}
        </ol>
      )}
      <div className={`flex items-center gap-2 ${compact ? "max-xl:hidden" : "ml-auto"}`} title="How secure this part looks, from your answers">
        <span className={`text-[13px] text-muted ${compact ? "max-2xl:sr-only" : ""}`}>Confidence</span>
        <span className={`h-1.5 overflow-hidden rounded-full bg-border ${compact ? "w-14 2xl:w-24" : "w-24"}`}>
          <span className="block h-full bg-accent" style={{ width: `${done ? 100 : pct}%` }} />
        </span>
      </div>
    </div>
  );
}
