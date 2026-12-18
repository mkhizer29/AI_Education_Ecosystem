"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

import {
  addMark,
  eraseAt,
  HIGHLIGHT_OPACITY,
  layered,
  newMarkId,
  PAGE_UNITS,
  strokePath,
  TEXT_SIZE,
  thin,
  toPageUnits,
  underlinePoints,
  WIDTHS,
  type InkTool,
  type Layer,
  type Mark,
  type Point,
} from "./ink-model";
import type { PaperInkController } from "./use-paper-ink";

export type Pen = { tool: InkTool; color: string };

/**
 * The page with the student's marks on top (E02). The SVG overlay uses page units in its viewBox
 * (1000 wide), so marks scale with the page at every zoom. In "read" mode the overlay lets clicks
 * through to the page; with a drawing tool it captures pen, touch and mouse input.
 */
export function InkSurface({
  page,
  ink,
  pen,
  hidden,
  children,
}: {
  page: number;
  ink: PaperInkController;
  pen: Pen;
  hidden: ReadonlySet<Layer>;
  children: ReactNode;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [draft, setDraft] = useState<Mark | null>(null);
  const [note, setNote] = useState<{ at: Point; text: string } | null>(null);
  const gesture = useRef<string | null>(null);
  const { setPageHeight } = ink;

  useEffect(() => {
    const element = boxRef.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize({ width, height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const unitsHigh = size.width > 0 ? (size.height / size.width) * PAGE_UNITS : PAGE_UNITS * 1.414;
  useEffect(() => {
    if (size.width > 0) setPageHeight(page, Math.round(unitsHigh * 10) / 10);
  }, [page, size.width, unitsHigh, setPageHeight]);

  const point = (e: React.PointerEvent): Point => {
    const rect = boxRef.current!.getBoundingClientRect();
    return toPageUnits(e.clientX, e.clientY, rect);
  };

  const drawing = pen.tool !== "read";
  const marks = layered(ink.pageInk(page).marks, hidden);

  const onDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!drawing || e.button > 0) return;
    e.preventDefault();
    const p = point(e);
    if (pen.tool === "text") {
      setNote({ at: p, text: "" });
      return;
    }
    e.currentTarget.setPointerCapture(e.pointerId);
    if (pen.tool === "eraser") {
      gesture.current = newMarkId();
      ink.update(page, (s) => eraseAt(s, p, gesture.current!));
      return;
    }
    const kind = pen.tool as Exclude<InkTool, "read" | "eraser" | "text">;
    setDraft({
      mark_id: newMarkId(),
      kind,
      color: pen.color,
      width: WIDTHS[kind],
      points: kind === "underline" ? [p, p] : [p],
      text: null,
      created_at: new Date().toISOString(),
    });
  };

  const onMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!drawing) return;
    if (pen.tool === "eraser" && gesture.current) {
      const p = point(e);
      ink.update(page, (s) => eraseAt(s, p, gesture.current!));
      return;
    }
    if (!draft) return;
    const p = point(e);
    setDraft((d) =>
      d && {
        ...d,
        points: d.kind === "underline" ? underlinePoints(d.points[0], p) : [...d.points, p],
      },
    );
  };

  const onUp = () => {
    gesture.current = null;
    if (!draft) return;
    const points = draft.kind === "underline" ? draft.points : thin(draft.points);
    const isDot = draft.kind === "underline" && Math.abs(points[1][0] - points[0][0]) < 4;
    if (!isDot) ink.update(page, (s) => addMark(s, { ...draft, points }));
    setDraft(null);
  };

  const commitNote = () => {
    if (note?.text.trim()) {
      const text = note.text.trim().slice(0, 500);
      ink.update(page, (s) =>
        addMark(s, {
          mark_id: newMarkId(),
          kind: "text",
          color: pen.color,
          width: WIDTHS.text,
          points: [note.at],
          text,
          created_at: new Date().toISOString(),
        }),
      );
    }
    setNote(null);
  };

  return (
    <div ref={boxRef} className="relative mx-auto w-fit" data-ink-page={page}>
      {children}
      <svg
        aria-label={`Your marks on page ${page}`}
        role="img"
        viewBox={`0 0 ${PAGE_UNITS} ${unitsHigh}`}
        preserveAspectRatio="none"
        className={`absolute inset-0 h-full w-full ${drawing ? "cursor-crosshair touch-none" : "pointer-events-none"}`}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
      >
        {marks.map((m) => (
          <MarkShape key={m.mark_id} mark={m} />
        ))}
        {draft && <MarkShape mark={draft} />}
      </svg>
      {note && size.width > 0 && (
        <input
          autoFocus
          aria-label="Note text"
          maxLength={500}
          value={note.text}
          onChange={(e) => setNote({ ...note, text: e.target.value })}
          onBlur={commitNote}
          onKeyDown={(e) => {
            if (e.key === "Enter") commitNote();
            if (e.key === "Escape") setNote(null);
          }}
          className="absolute rounded border border-brand-400 bg-white/95 px-1 text-neutral-900 shadow"
          style={{
            left: (note.at[0] / PAGE_UNITS) * size.width,
            top: (note.at[1] / PAGE_UNITS) * size.width - (TEXT_SIZE / PAGE_UNITS) * size.width,
            fontSize: Math.max(11, (TEXT_SIZE / PAGE_UNITS) * size.width),
            minWidth: 120,
          }}
        />
      )}
    </div>
  );
}

function MarkShape({ mark }: { mark: Mark }) {
  if (mark.kind === "text") {
    const [x, y] = mark.points[0];
    return (
      <text x={x} y={y} fill={mark.color} fontSize={TEXT_SIZE} fontFamily="sans-serif">
        {mark.text}
      </text>
    );
  }
  return (
    <path
      d={strokePath(mark.points)}
      fill="none"
      stroke={mark.color}
      strokeWidth={mark.width}
      strokeLinecap={mark.kind === "highlighter" ? "butt" : "round"}
      strokeLinejoin="round"
      opacity={mark.kind === "highlighter" ? HIGHLIGHT_OPACITY : 1}
    />
  );
}

/**
 * A PNG of the page with its marks, for the snapshot (E03 reads the handwriting). PDF pages are
 * drawn from their canvas; structured pages use a white background (their text is already known
 * to the server).
 */
export function renderSnapshotPng(page: number, marks: readonly Mark[]): string | null {
  const box = document.querySelector<HTMLElement>(`[data-ink-page="${page}"]`);
  if (!box) return null;
  const rect = box.getBoundingClientRect();
  if (rect.width === 0) return null;
  const width = PAGE_UNITS;
  const height = Math.round((rect.height / rect.width) * PAGE_UNITS);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, width, height);
  const pageCanvas = box.querySelector("canvas");
  if (pageCanvas) {
    try {
      ctx.drawImage(pageCanvas, 0, 0, width, height);
    } catch {
      // a tainted or empty canvas: keep the white background
    }
  }
  for (const mark of layered(marks)) {
    ctx.globalAlpha = mark.kind === "highlighter" ? HIGHLIGHT_OPACITY : 1;
    ctx.strokeStyle = mark.color;
    ctx.fillStyle = mark.color;
    if (mark.kind === "text") {
      ctx.font = `${TEXT_SIZE}px sans-serif`;
      ctx.fillText(mark.text ?? "", mark.points[0][0], mark.points[0][1]);
      continue;
    }
    ctx.lineWidth = mark.width;
    ctx.lineCap = mark.kind === "highlighter" ? "butt" : "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    mark.points.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
    if (mark.points.length === 1) ctx.lineTo(mark.points[0][0] + 0.01, mark.points[0][1]);
    ctx.stroke();
  }
  return canvas.toDataURL("image/png");
}
