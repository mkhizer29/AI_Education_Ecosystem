"use client";

import { MathExpr } from "../ui/math";
import { boardAt, type BoardItem, type BoardOp, type HighlightColor } from "./board-model";
import { VisualRenderer } from "./visuals/registry";

const HIGHLIGHT: Record<HighlightColor, string> = {
  yellow: "bg-yellow-100/90 ring-yellow-400 dark:bg-yellow-500/20 dark:ring-yellow-500/60",
  green: "bg-emerald-100/90 ring-emerald-400 dark:bg-emerald-500/20 dark:ring-emerald-500/60",
  red: "bg-rose-100/90 ring-rose-400 dark:bg-rose-500/20 dark:ring-rose-500/60",
  blue: "bg-sky-100/90 ring-sky-400 dark:bg-sky-500/20 dark:ring-sky-500/60",
};

/**
 * The AI instructor's working, built from real P02 whiteboard actions. Controlled: the parent
 * decides how many operations are shown (upTo), so the reveal position survives view
 * switches. Previous / Next / Show all step through the working.
 */
export function AIBoard({
  timeline,
  upTo: requested,
  onUpToChange,
}: {
  timeline: readonly BoardOp[];
  upTo: number;
  onUpToChange: (upTo: number) => void;
}) {
  const total = timeline.length;
  const upTo = Math.max(0, Math.min(requested, total));
  const items = boardAt(timeline, upTo);
  const set = (n: number) => onUpToChange(Math.max(0, Math.min(total, n)));

  if (total === 0) return null;

  return (
    <div className="space-y-4">
      {items.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted">
          {upTo === 0 ? "Press Next step to start the working." : "The instructor cleared the board."}
        </p>
      ) : (
        <ol className="space-y-2.5" aria-live="polite" aria-label="Instructor's working">
          {items.map((item, i) => (
            <BoardRow key={item.key} item={item} index={i} newGroup={i > 0 && items[i - 1].messageId !== item.messageId} />
          ))}
        </ol>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => set(upTo - 1)}
          disabled={upTo <= 0}
          className="rounded-lg border border-border px-3 py-1.5 text-sm font-medium hover:bg-border/40 disabled:cursor-not-allowed disabled:opacity-40"
        >
          Previous step
        </button>
        <button
          type="button"
          onClick={() => set(upTo + 1)}
          disabled={upTo >= total}
          className="rounded-lg bg-teal-700 px-3.5 py-1.5 text-sm font-medium text-white shadow-sm hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-40 dark:bg-teal-400 dark:text-teal-950"
        >
          Next step
        </button>
        {upTo < total && (
          <button type="button" onClick={() => set(total)} className="px-2 py-1.5 text-sm font-medium text-muted hover:text-foreground">
            Show all
          </button>
        )}
        <span className="ml-auto text-xs text-muted">
          Step {upTo} of {total}
        </span>
      </div>
    </div>
  );
}

function BoardRow({ item, index, newGroup }: { item: BoardItem; index: number; newGroup: boolean }) {
  const hl = item.highlight;
  return (
    <li
      data-key={item.key}
      data-highlight={hl?.color ?? undefined}
      className={`board-step ${newGroup ? "mt-5 border-t border-dashed border-border pt-5" : ""}`}
    >
      <div
        className={`grid grid-cols-[1.75rem_1fr] items-start gap-3 rounded-2xl px-3 py-2.5 transition-colors ${
          hl ? `ring-2 ${HIGHLIGHT[hl.color]}` : ""
        }`}
      >
        <span className="mt-0.5 grid size-7 place-items-center rounded-full bg-teal-100 text-xs font-semibold text-teal-800 dark:bg-teal-900 dark:text-teal-100">
          {index + 1}
        </span>
        <div className="min-w-0">
          {item.kind === "visual" && item.spec ? (
            <VisualRenderer spec={item.spec} />
          ) : item.kind === "math" ? (
            <>
              {item.label && <p className="text-xs font-semibold uppercase tracking-wide text-muted">{item.label}</p>}
              <div className="overflow-x-auto text-lg">
                <MathExpr latex={item.latex!} display className="!my-1 !text-left" />
              </div>
            </>
          ) : (
            <p className="text-[15px] leading-relaxed">{item.text}</p>
          )}
          {hl?.note && (
            <p className="mt-1 inline-flex items-center gap-1.5 rounded-full bg-surface/80 px-2.5 py-0.5 text-xs font-medium text-foreground/80">
              <span aria-hidden>✱</span> {hl.note}
            </p>
          )}
        </div>
      </div>
    </li>
  );
}
