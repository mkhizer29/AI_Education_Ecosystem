"use client";

import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";

import {
  BOARD_WIDTH,
  HIGHLIGHTER_OPACITY,
  HIGHLIGHTER_WIDTH,
  newStrokeId,
  PEN_WIDTH,
  strokePath,
  type Point,
  type Stroke,
  type Tool,
} from "./annotations";
import type { AnnotationsApi } from "./use-annotations";

const MIN_STEP = 1.5; // board units between sampled points

/**
 * Draws student annotations over `children` (the board content) with Pointer Events, so mouse,
 * touch and stylus all work. In "read" mode the layer ignores the pointer: text stays selectable
 * and the page scrolls normally. While a drawing tool is active, touch scrolling is disabled
 * on the board only, so a finger draws instead of scrolling.
 */
export function AnnotationLayer({
  annotations,
  tool,
  color,
  label,
  children,
  onStroke,
}: {
  annotations: AnnotationsApi;
  tool: Tool;
  color: string;
  label: string;
  children: ReactNode;
  /** A finished stroke, with the element it was drawn on (to place it against the content). */
  onStroke?: (stroke: Stroke, surface: HTMLElement) => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(BOARD_WIDTH * 0.6); // in board units
  const [draft, setDraft] = useState<Stroke | null>(null);
  const drawing = useRef<{ pointerId: number; stroke: Stroke } | null>(null);
  const erasing = useRef<{ pointerId: number; gesture: string } | null>(null);
  const active = tool !== "read";

  // Keep the SVG's coordinate space in step with the content's size.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const measure = () => {
      const { width, height: h } = el.getBoundingClientRect();
      if (width > 0) setHeight((h / width) * BOARD_WIDTH);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  function toBoard(e: ReactPointerEvent): Point {
    const rect = wrapRef.current!.getBoundingClientRect();
    const scale = BOARD_WIDTH / (rect.width || BOARD_WIDTH);
    return [(e.clientX - rect.left) * scale, (e.clientY - rect.top) * scale];
  }

  function onPointerDown(e: ReactPointerEvent<SVGSVGElement>) {
    if (!active || (e.pointerType === "mouse" && e.button !== 0)) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const point = toBoard(e);
    if (tool === "eraser") {
      const gesture = newStrokeId();
      erasing.current = { pointerId: e.pointerId, gesture };
      annotations.erase(point, gesture);
      return;
    }
    const stroke: Stroke = {
      id: newStrokeId(),
      tool,
      color,
      width: tool === "highlighter" ? HIGHLIGHTER_WIDTH : PEN_WIDTH,
      points: [point],
    };
    drawing.current = { pointerId: e.pointerId, stroke };
    setDraft(stroke);
  }

  function onPointerMove(e: ReactPointerEvent<SVGSVGElement>) {
    const point = toBoard(e);
    if (erasing.current?.pointerId === e.pointerId) {
      annotations.erase(point, erasing.current.gesture);
      return;
    }
    const d = drawing.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const last = d.stroke.points[d.stroke.points.length - 1];
    if (Math.hypot(point[0] - last[0], point[1] - last[1]) < MIN_STEP) return;
    d.stroke = { ...d.stroke, points: [...d.stroke.points, point] };
    setDraft(d.stroke);
  }

  function finish(e: ReactPointerEvent<SVGSVGElement>, cancelled: boolean) {
    if (erasing.current?.pointerId === e.pointerId) {
      erasing.current = null;
      return;
    }
    const d = drawing.current;
    if (!d || d.pointerId !== e.pointerId) return;
    drawing.current = null;
    setDraft(null);
    // An interrupted stroke keeps what was drawn, unless it was only an accidental touch.
    if (!cancelled || d.stroke.points.length > 1) {
      annotations.add(d.stroke);
      if (!cancelled && wrapRef.current) onStroke?.(d.stroke, wrapRef.current);
    }
  }

  const shown = draft ? [...annotations.strokes, draft] : annotations.strokes;

  return (
    <div ref={wrapRef} className="relative">
      {children}
      <svg
        role="img"
        aria-label={`${label}: ${annotations.strokes.length} student mark${annotations.strokes.length === 1 ? "" : "s"}`}
        data-testid="annotation-layer"
        viewBox={`0 0 ${BOARD_WIDTH} ${Math.max(1, height)}`}
        preserveAspectRatio="none"
        className={`absolute inset-0 h-full w-full ${
          active ? "touch-none" : "pointer-events-none"
        } ${tool === "eraser" ? "cursor-cell" : active ? "cursor-crosshair" : ""}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(e) => finish(e, false)}
        onPointerCancel={(e) => finish(e, true)}
        onLostPointerCapture={(e) => finish(e, true)}
      >
        {shown.map((s) => (
          <path
            key={s.id}
            data-tool={s.tool}
            d={strokePath(s.points)}
            fill="none"
            stroke={s.color}
            strokeWidth={s.width}
            strokeOpacity={s.tool === "highlighter" ? HIGHLIGHTER_OPACITY : 1}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ))}
      </svg>
    </div>
  );
}
