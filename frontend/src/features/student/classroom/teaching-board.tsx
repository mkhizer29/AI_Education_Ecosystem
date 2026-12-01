"use client";

import { useState, type ReactNode } from "react";

import type { Lesson } from "@/lib/api/types";

import { MathExpr } from "../ui/math";
import { EmptyState } from "../ui/states";
import { AIBoard } from "../whiteboard/ai-board";
import { AnnotationLayer } from "../whiteboard/annotation-layer";
import { annotationStorageKey, PEN_COLORS, HIGHLIGHTER_COLORS, type Tool } from "../whiteboard/annotations";
import type { BoardOp } from "../whiteboard/board-model";
import { BoardToolbar } from "../whiteboard/board-toolbar";
import { GraphLab } from "../whiteboard/graph-lab";
import { useAnnotations } from "../whiteboard/use-annotations";

type WorkedExample = Lesson["worked_examples"][number];
type View = "live" | "example" | "graph";

/**
 * Teaching whiteboard (P04). Two views:
 * - "Live board": the AI instructor's working, built from the current session's real
 *   whiteboard actions (`timeline`). Student notes here belong to that session.
 * - "Worked example": the lesson's curriculum example (works without any AI key). Student
 *   notes here belong to the lesson.
 * Student annotations are drawn on a separate layer and never change the AI's content.
 */
export function TeachingBoard({
  lesson,
  timeline = [],
  studentId = "",
  sessionId = null,
  sessionActive = false,
  stepNewReplies = false,
  controlledUpTo = null,
  onTakeOver,
  presenter = null,
}: {
  lesson: Lesson;
  timeline?: readonly BoardOp[];
  studentId?: string;
  sessionId?: string | null;
  sessionActive?: boolean;
  /** True when the latest change was a new reply: reveal its steps one at a time. */
  stepNewReplies?: boolean;
  /** Set while the tutor is playing a turn: how many board operations are written so far. */
  controlledUpTo?: number | null;
  /** The student stepped the board themselves during playback. */
  onTakeOver?: () => void;
  /** Drawn standing in the board's bottom-right corner on the live view (the tutor character). */
  presenter?: ReactNode;
}) {
  const [view, setView] = useState<{ value: View; ops: number }>({
    value: timeline.length > 0 ? "live" : "example",
    ops: timeline.length,
  });
  const [reveal, setReveal] = useState({ upTo: timeline.length, known: timeline.length });

  // The working changed (a new reply, a restored session, or a fresh start): adjust during
  // render. A new reply shows its first step and brings the live board into view.
  let current = view.value;
  let upTo = reveal.upTo;
  if (timeline.length !== reveal.known) {
    const grew = timeline.length > reveal.known;
    upTo = grew && stepNewReplies ? reveal.known + 1 : timeline.length;
    setReveal({ upTo, known: timeline.length });
  }
  if (timeline.length !== view.ops) {
    current = timeline.length > view.ops ? "live" : current;
    setView({ value: current, ops: timeline.length });
  }

  const [tool, setTool] = useState<Tool>("read");
  const [penColor, setPenColor] = useState<string>(PEN_COLORS[0]);
  const [markerColor, setMarkerColor] = useState<string>(HIGHLIGHTER_COLORS[0]);

  const liveNotes = useAnnotations(
    annotationStorageKey({ studentId, lessonId: lesson.lesson_id, surface: "live", sessionId: sessionId ?? "none" }),
  );
  const exampleNotes = useAnnotations(
    annotationStorageKey({ studentId, lessonId: lesson.lesson_id, surface: "example" }),
  );
  const graphNotes = useAnnotations(
    annotationStorageKey({ studentId, lessonId: lesson.lesson_id, surface: "graph" }),
  );
  const notes = current === "live" ? liveNotes : current === "graph" ? graphNotes : exampleNotes;
  const color = tool === "highlighter" ? markerColor : penColor;

  const tab = (value: View, label: string) => (
    <button
      type="button"
      role="tab"
      aria-selected={current === value}
      onClick={() => setView({ value, ops: timeline.length })}
      className={`border-b-2 px-1 pb-1 text-sm transition-colors ${
        current === value
          ? "border-accent font-semibold text-foreground"
          : "border-transparent text-muted hover:text-foreground"
      }`}
    >
      {label}
    </button>
  );

  return (
    <section
      aria-labelledby="board-title"
      className="flex h-[36rem] flex-col overflow-hidden rounded-xl border border-border bg-surface lg:h-[calc(100dvh-12rem)] lg:min-h-[32rem]"
    >
      <header className="space-y-3 border-b border-border px-5 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-medium text-brand-700 dark:text-brand-300">Whiteboard</p>
            <h2 id="board-title" className="truncate text-base font-bold">
              {lesson.title}
            </h2>
          </div>
          <div role="tablist" aria-label="Board view" className="flex gap-4">
            {tab("live", "Live board")}
            {tab("example", "Worked example")}
            {tab("graph", "Graph")}
          </div>
        </div>
        <BoardToolbar
          tool={tool}
          onToolChange={setTool}
          color={color}
          onColorChange={tool === "highlighter" ? setMarkerColor : setPenColor}
          canUndo={notes.canUndo}
          onUndo={notes.undo}
          hasMarks={notes.strokes.length > 0}
          onClear={notes.clear}
        />
      </header>

      <div className="relative min-h-0 flex-1" data-board-root>
      {presenter && current === "live" && (
        // Phones get a smaller tutor in the same corner; its hand still follows the board.
        <div className="absolute right-1 bottom-0 z-10 origin-bottom-right scale-[0.62] sm:right-2 sm:scale-100">
          {presenter}
        </div>
      )}
      <div
        className={`board-surface h-full overflow-y-auto ${presenter ? "[--write-margin:150px] sm:[--write-margin:56px]" : ""}`}
      >
        {current === "live" ? (
          <AnnotationLayer annotations={liveNotes} tool={tool} color={color} label="Live board notes">
            <div className={`min-h-[24rem] px-5 py-6 sm:px-8 ${presenter ? "pb-36 sm:pr-48 sm:pb-6" : ""}`}>
              {timeline.length > 0 ? (
                <AIBoard
                  hasPresenter={Boolean(presenter)}
                  timeline={timeline}
                  upTo={controlledUpTo ?? upTo}
                  onUpToChange={(n) => {
                    onTakeOver?.();
                    setReveal({ upTo: n, known: timeline.length });
                  }}
                />
              ) : (
                <div className="mx-auto max-w-sm py-10 text-center">
                  <p className="font-medium">The instructor&apos;s working will appear here</p>
                  <p className="mt-1 text-sm text-muted">
                    {sessionActive
                      ? "Ask for a step-by-step explanation and the equations and highlights show up on this board."
                      : "Start the lesson and the tutor will write its working here."}
                  </p>
                  <p className="mt-3 text-xs text-muted">You can draw on the board at any time with the tools above.</p>
                </div>
              )}
            </div>
          </AnnotationLayer>
        ) : current === "graph" ? (
          <AnnotationLayer annotations={graphNotes} tool={tool} color={color} label="Graph notes">
            <GraphLab />
          </AnnotationLayer>
        ) : (
          <AnnotationLayer annotations={exampleNotes} tool={tool} color={color} label="Worked example notes">
            <WorkedExampleView lesson={lesson} />
          </AnnotationLayer>
        )}
      </div>

      </div>
      <footer className="border-t border-border bg-background/60 px-5 py-2.5 text-xs text-muted">
        {current === "live"
          ? "Written by the tutor during this session. Your marks are kept for this session in this browser tab."
          : current === "graph"
            ? "Your own graphs. Switch to Read mode to type or use the sliders; your marks are kept for this lesson in this tab."
            : "Worked example from the curriculum. Your marks are kept for this lesson in this browser tab."}
      </footer>
    </section>
  );
}

function WorkedExampleView({ lesson }: { lesson: Lesson }) {
  const [exampleIndex, setExampleIndex] = useState(0);
  const example = lesson.worked_examples[exampleIndex];
  return (
    <div className="space-y-6 px-5 py-6 sm:px-8">
      <div className="max-w-2xl">
        <p className="text-xs font-semibold uppercase tracking-wider text-muted">In this lesson</p>
        <p className="mt-1.5 text-[15px] leading-relaxed text-foreground/90">{lesson.summary}</p>
      </div>
      {lesson.worked_examples.length === 0 || !example ? (
        <EmptyState title="No worked examples yet">
          This lesson doesn&apos;t include a worked example in the curriculum.
        </EmptyState>
      ) : (
        <div className="space-y-4">
          {lesson.worked_examples.length > 1 && (
            <div role="tablist" aria-label="Worked examples" className="flex flex-wrap gap-1.5">
              {lesson.worked_examples.map((ex, i) => (
                <button
                  key={ex.title}
                  type="button"
                  role="tab"
                  aria-selected={i === exampleIndex}
                  onClick={() => setExampleIndex(i)}
                  className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${
                    i === exampleIndex ? "bg-accent text-white" : "border border-border text-muted hover:text-foreground"
                  }`}
                >
                  Example {i + 1}
                </button>
              ))}
            </div>
          )}
          <WorkedExampleSteps key={`${lesson.lesson_id}:${exampleIndex}`} example={example} />
        </div>
      )}
    </div>
  );
}

function WorkedExampleSteps({ example }: { example: WorkedExample }) {
  const [shown, setShown] = useState(1);
  const total = example.steps.length;
  const done = shown >= total;

  return (
    <div>
      <div className="rounded-xl border border-sun-200/80 bg-sun-50/70 px-4 py-3 dark:border-sun-900/50 dark:bg-sun-950/30">
        <p className="text-xs font-semibold text-sun-800 dark:text-sun-200">Worked example · {example.title}</p>
        <div className="mt-1.5 text-[15px]">
          {example.problem_latex ? (
            <MathExpr latex={example.problem_latex} display className="!my-1 !text-left" />
          ) : (
            <p>{example.problem}</p>
          )}
        </div>
      </div>

      <ol className="mt-4 space-y-2" aria-live="polite">
        {example.steps.slice(0, shown).map((step, i) => (
          <li
            key={step.index}
            className="board-step grid grid-cols-[2rem_1fr] items-start gap-3 rounded-xl px-2 py-2 sm:grid-cols-[2rem_minmax(8rem,auto)_1fr] sm:items-center"
          >
            <span className="font-display text-sm text-muted tabular-nums">
              {i + 1}
            </span>
            <span className="text-lg">{step.latex ? <MathExpr latex={step.latex} /> : <code>{step.expression}</code>}</span>
            <span className="col-start-2 text-sm text-muted sm:col-start-3">{step.explanation}</span>
          </li>
        ))}
      </ol>

      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setShown((n) => Math.max(1, n - 1))}
          disabled={shown <= 1}
          className="rounded-lg border border-border px-3 py-1.5 text-sm font-medium hover:bg-border/40 disabled:cursor-not-allowed disabled:opacity-40"
        >
          Previous step
        </button>
        <button
          type="button"
          onClick={() => setShown((n) => Math.min(total, n + 1))}
          disabled={done}
          className="rounded-md bg-accent px-3.5 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-40 dark:text-[#151412]"
        >
          Next step
        </button>
        {!done && (
          <button type="button" onClick={() => setShown(total)} className="px-2 py-1.5 text-sm font-medium text-muted hover:text-foreground">
            Show all
          </button>
        )}
        <span className="ml-auto text-xs text-muted">
          Step {Math.min(shown, total)} of {total}
        </span>
      </div>
    </div>
  );
}
