"use client";

import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";

import { MathExpr } from "../ui/math";
import { activeKeyAt, boardAt, type BoardItem, type BoardOp, type HighlightColor } from "./board-model";
import { VisualRenderer } from "./visuals/registry";

/** Highlighter colours, swiped behind the line like a real marker. */
const HIGHLIGHT: Record<HighlightColor, string> = {
  yellow: "rgb(238 209 119 / 0.55)",
  green: "rgb(110 200 150 / 0.4)",
  red: "rgb(240 130 120 / 0.38)",
  blue: "rgb(140 180 225 / 0.45)",
};

/**
 * The tutor's working on a whiteboard, built from real whiteboard actions. Controlled: the
 * parent decides how many operations are shown (upTo). Lines that appear while the page is open
 * are written left to right with a marker tip; lines already there when the board opens (e.g. a
 * restored lesson) are shown at once.
 */
export function AIBoard({
  timeline,
  upTo: requested,
  onUpToChange,
  hasPresenter = false,
  still = false,
  steps = true,
  clearedNote = "The instructor cleared the board.",
  onPick,
}: {
  timeline: readonly BoardOp[];
  upTo: number;
  hasPresenter?: boolean;
  /** Showing an earlier board: nothing is being written, so nothing animates or scrolls. */
  still?: boolean;
  /** Offer Previous / Next step. */
  steps?: boolean;
  clearedNote?: string;
  onUpToChange: (upTo: number) => void;
  /** Set while the student is choosing a line to ask about: tapping one picks it. */
  onPick?: (key: string) => void;
}) {
  const total = timeline.length;
  const upTo = Math.max(0, Math.min(requested, total));
  const items = boardAt(timeline, upTo);
  const activeKey = activeKeyAt(timeline, upTo);
  const set = (n: number) => onUpToChange(Math.max(0, Math.min(total, n)));
  const listRef = useRef<HTMLOListElement>(null);
  const written = useRef(upTo);
  // Lines already on the board when it first rendered are shown at once, never re-written.
  const [initialKeys] = useState(() => new Set(items.map((i) => i.key)));

  // The answer area opening under the board makes the board shorter: keep the newest line in view.
  useEffect(() => {
    const scroller = listRef.current?.closest(".overflow-y-auto");
    if (still || !scroller || typeof ResizeObserver === "undefined") return;
    let height = scroller.clientHeight;
    const observer = new ResizeObserver(() => {
      const next = scroller.clientHeight;
      const last = listRef.current?.lastElementChild;
      if (next < height - 8 && last) {
        const below = last.getBoundingClientRect().bottom - scroller.getBoundingClientRect().bottom;
        if (below > -8) scroller.scrollBy?.({ top: below + 32 });
      }
      height = next;
    });
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [still]);

  // Keep what the tutor is writing in view (it writes while it talks): the newest item, and
  // above all the active part of it (e.g. the label just drawn on a tall figure).
  useEffect(() => {
    const last = listRef.current?.lastElementChild;
    const scroller = last?.closest(".overflow-y-auto");
    if (upTo > written.current && last && scroller) {
      // Leave room under the newest line for the tutor standing in the corner (--write-margin).
      const margin = parseFloat(getComputedStyle(scroller).getPropertyValue("--write-margin")) || 48;
      const view = scroller.getBoundingClientRect();
      const below = last.getBoundingClientRect().bottom - view.bottom;
      let delta = below > -margin / 3 ? below + margin : 0;
      const active = listRef.current?.querySelector("[data-board-active]")?.getBoundingClientRect();
      if (active && active.top - delta < view.top + 12) delta = active.top - view.top - 12;
      if (active && active.bottom - delta > view.bottom - 12) delta = active.bottom - view.bottom + margin;
      const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      if (Math.abs(delta) > 4) scroller.scrollBy?.({ top: delta, behavior: reduce ? "auto" : "smooth" });
    }
    written.current = upTo;
  }, [upTo]);

  if (total === 0) return null;

  return (
    <div className="space-y-4">
      {items.length === 0 ? (
        <p className="py-10 text-center font-hand text-xl text-muted">
          {upTo === 0 ? "Press Next step to start the working." : clearedNote}
        </p>
      ) : (
        <ol ref={listRef} className="space-y-3" aria-live="polite" aria-label="Instructor's working">
          {items.map((item, i) => (
            <BoardRow
              key={item.key}
              item={item}
              animate={!initialKeys.has(item.key)}
              active={item.key === activeKey}
              newGroup={i > 0 && items[i - 1].messageId !== item.messageId}
              onPick={onPick}
            />
          ))}
        </ol>
      )}

      <div
        className={`flex-wrap items-center gap-2 border-t border-border/70 pt-3 ${hasPresenter ? "max-sm:pr-28" : ""} ${
          still || !steps ? "hidden" : "flex"
        }`}
      >
        <button
          type="button"
          onClick={() => set(upTo - 1)}
          disabled={upTo <= 0}
          className="rounded-md border border-border px-3 py-1 text-sm hover:bg-border/40 disabled:cursor-not-allowed disabled:opacity-40"
        >
          Previous step
        </button>
        <button
          type="button"
          onClick={() => set(upTo + 1)}
          disabled={upTo >= total}
          className="rounded-md border border-border px-3 py-1 text-sm hover:bg-border/40 disabled:cursor-not-allowed disabled:opacity-40"
        >
          Next step
        </button>
        {upTo < total && (
          <button type="button" onClick={() => set(total)} className="px-2 py-1 text-sm text-muted hover:text-foreground">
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

function writeMs(item: BoardItem): number {
  const size = item.kind === "math" ? (item.latex?.length ?? 10) : (item.text?.length ?? 10);
  return Math.min(1900, Math.max(650, size * 40));
}

/** Writes its content left to right with a marker tip (only when `animate`). */
function Written({ animate, ms, children }: { animate: boolean; ms: number; children: ReactNode }) {
  if (!animate) return <span className="inline-block max-w-full">{children}</span>;
  return (
    <span className="relative inline-block max-w-full" style={{ "--write-ms": `${ms}ms` } as CSSProperties}>
      <span className="write-in inline-block max-w-full">{children}</span>
      <span aria-hidden className="write-pen">
        <svg viewBox="0 0 24 24" width="22" height="22">
          <path d="M3 21l3.5-1 12-12-2.5-2.5-12 12z" fill="#1f4e79" />
          <path d="M16 5.5l2.5 2.5 1.8-1.8a1.2 1.2 0 0 0 0-1.7l-.8-.8a1.2 1.2 0 0 0-1.7 0z" fill="#8a857a" />
        </svg>
      </span>
    </span>
  );
}

function BoardRow({
  item,
  animate,
  active,
  newGroup,
  onPick,
}: {
  onPick?: (key: string) => void;
  item: BoardItem;
  animate: boolean;
  /** The tutor is writing or pointing at this item (the character's hand follows it). */
  active: boolean;
  newGroup: boolean;
}) {
  const hl = item.highlight;
  const ms = writeMs(item);
  return (
    <li
      data-key={item.key}
      data-highlight={hl?.color ?? undefined}
      data-note={item.style}
      {...(onPick
        ? {
            role: "button",
            tabIndex: 0,
            "aria-label": `Ask about: ${item.text ?? item.latex ?? item.spec?.title ?? "this drawing"}`,
            onClick: () => onPick(item.key),
            onKeyDown: (e: ReactKeyboardEvent) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), onPick(item.key)),
          }
        : {})}
      className={`${newGroup ? "mt-6 border-t border-dashed border-border/70 pt-6" : item.style === "bullet" ? "pl-4 !mt-1.5" : ""} ${
        onPick ? "cursor-pointer rounded-lg outline-2 outline-offset-2 outline-transparent hover:bg-accent/5 hover:outline-accent/40 focus-visible:outline-accent" : ""
      }`}
    >
      {item.kind === "visual" && item.spec ? (
        <div
          className={animate && item.spec.type !== "draw_figure" ? "board-step" : ""}
          data-board-active={active && item.spec.type !== "draw_figure" ? "true" : undefined}
        >
          <VisualRenderer spec={item.spec} active={active} animate={animate} />
        </div>
      ) : (
        <div className="min-w-0">
          {item.kind === "math" && item.label && (
            <p className="font-hand text-base text-muted">{item.label}</p>
          )}
          <Written animate={animate} ms={ms}>
            <span
              data-board-active={active ? "true" : undefined}
              className={`board-ink inline-block rounded-sm px-1.5 ${hl ? "marker-swipe" : ""}`}
              style={hl ? ({ "--marker": HIGHLIGHT[hl.color] } as CSSProperties) : undefined}
            >
              {item.kind === "math" ? (
                <span className="block overflow-x-auto text-xl">
                  <MathExpr latex={item.latex!} display className="!my-0.5 !text-left" />
                </span>
              ) : item.style === "heading" ? (
                <span className="font-hand text-[25px] font-bold leading-snug underline decoration-2 underline-offset-4">
                  {item.text}
                </span>
              ) : item.style === "bullet" ? (
                <span className="font-hand text-[21px] leading-snug">
                  <span aria-hidden className="mr-2">•</span>
                  {item.text}
                </span>
              ) : (
                <span className="font-hand text-[22px] leading-snug">{item.text}</span>
              )}
            </span>
          </Written>
          {hl?.note && (
            <p className="mt-0.5 font-hand text-lg text-[#b42318]">
              <span aria-hidden>← </span>
              <span>{hl.note}</span>
            </p>
          )}
        </div>
      )}
    </li>
  );
}
