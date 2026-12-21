"use client";

import { useMemo, useState, type ReactNode } from "react";

import type { Lesson } from "@/lib/api/types";

import { MathExpr, MathText } from "../ui/math";
import { EmptyState } from "../ui/states";
import { AIBoard } from "../whiteboard/ai-board";
import { AnnotationLayer } from "../whiteboard/annotation-layer";
import { annotationStorageKey, BOARD_WIDTH, PEN_COLORS, HIGHLIGHTER_COLORS, type Stroke, type Tool } from "../whiteboard/annotations";
import { gestureOf, MARK_CONFIDENCE, targetOf, type Box, type Gesture } from "../whiteboard/board-marks";
import { boardAt, boardPages, type BoardItem, type BoardOp } from "../whiteboard/board-model";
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
  dock = null,
  overlay = null,
  caption = null,
  live = false,
  fill = false,
  onAsk,
  onMarkStart,
  onMarkEnd,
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
  /** The student's turn, at the bottom of the board. */
  dock?: ReactNode;
  /** Shown over the middle of the board (before the lesson starts). */
  overlay?: ReactNode;
  /** Subtitles, over the bottom centre of the live board (clear of the tutor in the corner). */
  caption?: ReactNode;
  /** The tutor is presenting right now. */
  live?: boolean;
  /** Fill the classroom instead of being a card of its own. */
  fill?: boolean;
  /** Ask the tutor about a board item the student marked or tapped (FYP-25). */
  onAsk?: (text: string, ref: BoardRef) => void;
  /** A question card about the board opened (the tutor should stop and listen), or closed. */
  onMarkStart?: () => void;
  onMarkEnd?: (asked: boolean) => void;
}) {
  const [view, setView] = useState<{ value: View; ops: number }>({
    value: timeline.length > 0 || lesson.worked_examples.length === 0 ? "live" : "example",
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

  // Earlier boards: what was on the board before each time it was cleared.
  const pages = useMemo(() => boardPages(timeline), [timeline]);
  const [review, setReview] = useState<{ page: number; ops: number } | null>(null);
  const reviewing = review && review.page < pages.length - 1 ? review.page : null;
  const shownPage = reviewing ?? pages.length - 1;

  const [tool, setTool] = useState<Tool>("read");
  // Asking about the board: what the student marked (or tapped), and the question card.
  const [mark, setMark] = useState<MarkState>(null);
  const [picking, setPicking] = useState(false);
  const boardItems = useMemo(() => boardAt(timeline), [timeline]);
  const openMark = (next: MarkState) => {
    if (!mark && !picking && next) onMarkStart?.();
    setMark(next);
  };
  const closeMark = (asked: boolean) => {
    // A circle or underline drawn to ask was a pointer, not a note: it goes once it has been
    // used (the board reflows later and it would end up round a different line).
    const used = mark?.strokeId ?? null;
    if (used && liveNotes.strokes.at(-1)?.id === used) liveNotes.undo();
    setMark(null);
    setPicking(false);
    onMarkEnd?.(asked);
  };
  const pick = (key: string) => {
    setPicking(false);
    const item = boardItems.find((i) => i.key === key);
    if (item) setMark({ kind: "sure", item, gesture: "tap", confidence: 1, strokeId: mark?.strokeId ?? null });
  };
  // A finished pen or highlighter stroke on the live board: does it point at an item?
  const onStroke = (stroke: Stroke, surface: HTMLElement) => {
    const gesture = gestureOf(stroke);
    if (!gesture) return; // a note or a doodle: just a mark
    const frame = surface.getBoundingClientRect();
    const scale = BOARD_WIDTH / (frame.width || BOARD_WIDTH);
    const candidates = [...surface.querySelectorAll<HTMLElement>("[data-key]")].map((el) => {
      const r = el.getBoundingClientRect();
      const box: Box = {
        left: (r.left - frame.left) * scale,
        top: (r.top - frame.top) * scale,
        right: (r.right - frame.left) * scale,
        bottom: (r.bottom - frame.top) * scale,
      };
      return { key: el.dataset.key ?? "", box };
    });
    const xs = stroke.points.map((p) => p[0]);
    const ys = stroke.points.map((p) => p[1]);
    const box: Box = { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
    const target = targetOf(gesture, box, candidates);
    const item = target ? boardItems.find((i) => i.key === target.key) : undefined;
    if (target && item && target.confidence >= MARK_CONFIDENCE) {
      openMark({ kind: "sure", item, gesture, confidence: target.confidence, strokeId: stroke.id });
    } else if (target) {
      openMark({ kind: "unsure", gesture, confidence: target.confidence, strokeId: stroke.id });
      setPicking(true); // not sure which line: the student taps it
    }
  };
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
      className={
        fill
          ? "flex min-h-0 flex-1 flex-col overflow-hidden"
          : "flex h-[36rem] flex-col overflow-hidden rounded-xl border border-border bg-surface lg:h-[calc(100dvh-12rem)] lg:min-h-[32rem]"
      }
    >
      <header
        className={`border-b border-border ${
          fill ? "flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-1.5" : "space-y-3 px-5 py-3"
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className={fill ? "sr-only" : "min-w-0"}>
            <p className="text-xs font-medium text-brand-700 dark:text-brand-300">Whiteboard</p>
            <h2 id="board-title" className="truncate text-base font-bold">
              {lesson.title}
            </h2>
          </div>
          <div role="tablist" aria-label="Board view" className={fill ? "flex gap-2.5 [&>button]:text-[13px]" : "flex gap-4"}>
            {tab("live", "Live board")}
            {tab("example", "Worked example")}
            {tab("graph", "Graph")}
          </div>
          {onAsk && current === "live" && timeline.length > 0 && reviewing === null && (
            <button
              type="button"
              aria-pressed={picking}
              title="Tap a line or drawing to ask about it. You can also circle, underline or highlight it with the pen."
              onClick={() => {
                if (picking || mark) closeMark(false);
                else {
                  onMarkStart?.();
                  setPicking(true);
                }
              }}
              className={`rounded-md px-2 py-0.5 text-[13px] font-medium ${
                picking ? "bg-accent text-white dark:text-[#151412]" : "text-accent hover:bg-accent/10"
              }`}
            >
              {picking ? "Tap a line…" : "Ask about the board"}
            </button>
          )}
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
        {current === "live" && pages.length > 1 && (
          <div className="ml-auto flex items-center gap-1 text-[13px]" role="group" aria-label="Earlier boards">
            <button
              type="button"
              aria-label="Previous board"
              disabled={shownPage === 0}
              onClick={() => setReview({ page: shownPage - 1, ops: timeline.length })}
              className="rounded px-1.5 py-0.5 hover:bg-border/50 disabled:opacity-40"
            >
              ‹
            </button>
            <span className="text-muted">
              Board {shownPage + 1} of {pages.length}
            </span>
            <button
              type="button"
              aria-label="Next board"
              disabled={shownPage === pages.length - 1}
              onClick={() => setReview({ page: shownPage + 1, ops: timeline.length })}
              className="rounded px-1.5 py-0.5 hover:bg-border/50 disabled:opacity-40"
            >
              ›
            </button>
            {reviewing !== null && (
              <button
                type="button"
                onClick={() => setReview(null)}
                className="rounded bg-accent px-2 py-0.5 text-xs font-semibold text-white dark:text-[#151412]"
              >
                {live ? "Back to live" : "Back to the board"}
              </button>
            )}
          </div>
        )}
      </header>

      <div className={`relative flex-1 ${fill ? "min-h-[8.5rem] shrink-0 basis-0 sm:min-h-[11rem]" : "min-h-0"}`} data-board-root>
      {overlay && <div className="absolute inset-0 z-20 grid place-items-center overflow-y-auto p-4">{overlay}</div>}
      {onAsk && current === "live" && (mark || picking) && (
        <AskCard
          mark={mark}
          onAsk={(text) => {
            if (mark?.kind !== "sure") return;
            const [messageId, actionId] = splitKey(mark.item.key);
            onAsk(text, { message_id: messageId, action_id: actionId, gesture: mark.gesture, confidence: mark.confidence });
            closeMark(true);
          }}
          onCancel={() => closeMark(false)}
        />
      )}
      {caption && current === "live" && (
        <div className={`pointer-events-none absolute inset-x-0 bottom-2 z-[15] flex justify-center px-3 ${presenter ? "pr-24 sm:pr-44" : ""}`}>
          {caption}
        </div>
      )}
      {presenter && (
        // Phones get a smaller tutor in the same corner; its hand still follows the board.
        <div className="pointer-events-none absolute right-1 bottom-0 z-10 origin-bottom-right scale-[0.62] sm:right-2 sm:scale-100 [@media(max-height:820px)]:scale-[0.72] max-sm:[@media(max-height:900px)]:scale-[0.55]">
          {presenter}
        </div>
      )}
      <div
        className={`board-surface h-full overflow-y-auto ${
          caption ? "[--write-margin:170px] sm:[--write-margin:104px]" : presenter ? "[--write-margin:150px] sm:[--write-margin:56px]" : ""
        }`}
      >
        {current === "live" ? (
          <AnnotationLayer annotations={liveNotes} tool={tool} color={color} label="Live board notes" onStroke={onAsk ? onStroke : undefined}>
            <div className={`min-h-[24rem] px-5 py-6 sm:px-8 ${presenter ? "pb-36 sm:pr-48" : ""} ${caption ? "sm:pb-24" : presenter ? "sm:pb-6" : ""}`}>
              {timeline.length > 0 ? (
                <AIBoard
                  hasPresenter={Boolean(presenter)}
                  // Looking back at an earlier board never moves the live one.
                  key={reviewing === null ? "live" : `page-${reviewing}`}
                  still={reviewing !== null}
                  steps={!(fill && live)}
                  clearedNote={fill ? (live ? "Fresh board." : "Fresh board. Your question is below.") : undefined}
                  timeline={timeline}
                  upTo={reviewing !== null ? pages[reviewing] : (controlledUpTo ?? upTo)}
                  onUpToChange={(n) => {
                    onTakeOver?.();
                    setReveal({ upTo: n, known: timeline.length });
                  }}
                  onPick={picking && reviewing === null ? pick : undefined}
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
      {dock}
      <footer className={fill ? "sr-only" : "border-t border-border bg-background/60 px-5 py-2.5 text-xs text-muted"}>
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

export type BoardRef = { message_id: string; action_id: string; gesture: Gesture | "tap"; confidence: number };

type MarkState =
  | { kind: "sure"; item: BoardItem; gesture: Gesture | "tap"; confidence: number; strokeId?: string | null }
  | { kind: "unsure"; gesture: Gesture; confidence: number; strokeId?: string | null }
  | null;

function splitKey(key: string): [string, string] {
  const at = key.indexOf(":");
  return [key.slice(0, at), key.slice(at + 1)];
}

/** What a board item says, short, for the question card. */
function labelOf(item: BoardItem): string {
  const raw = item.text ?? (item.latex ? `$${item.latex}$` : null) ?? item.spec?.title ?? "this drawing";
  return raw.length > 80 ? `${raw.slice(0, 77).trimEnd()}…` : raw;
}

const QUESTIONS = ["Explain this", "Why?", "Give me an example"] as const;

/**
 * The question card over the board. Sure of the item: ask about it in one tap. Not sure (the
 * mark could mean two lines): say so and let the student tap the line they meant. Nothing is
 * guessed.
 */
function AskCard({ mark, onAsk, onCancel }: { mark: MarkState; onAsk: (text: string) => void; onCancel: () => void }) {
  return (
    <div
      role="dialog"
      aria-label="Ask about the board"
      className="absolute top-2 left-1/2 z-30 w-[min(30rem,calc(100%-1.5rem))] -translate-x-1/2 rounded-xl border border-border bg-surface p-3 shadow-lift"
    >
      {mark?.kind === "sure" ? (
        <>
          <p className="text-[13px] text-muted">Ask about</p>
          <p className="mt-0.5 font-medium leading-snug" data-testid="ask-target">
            <MathText text={labelOf(mark.item)} className="!whitespace-normal" />
          </p>
          <div className="mt-2.5 flex flex-wrap gap-2">
            {QUESTIONS.map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => onAsk(q)}
                className="rounded-lg bg-accent px-3 py-1.5 text-sm font-semibold text-white hover:bg-brand-700 dark:text-[#151412]"
              >
                {q}
              </button>
            ))}
            <button type="button" onClick={onCancel} className="ml-auto rounded-lg px-2 py-1.5 text-sm text-muted hover:text-foreground">
              Cancel
            </button>
          </div>
        </>
      ) : (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <p role="status" className="min-w-0 flex-1">
            {mark?.kind === "unsure"
              ? "I'm not sure which line you marked. Tap the one you mean."
              : "Tap a line or drawing on the board to ask about it."}
          </p>
          <button type="button" onClick={onCancel} className="rounded-lg px-2 py-1 text-sm text-muted hover:text-foreground">
            Cancel
          </button>
        </div>
      )}
    </div>
  );
}
