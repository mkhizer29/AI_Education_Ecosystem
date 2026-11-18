"use client";

import { useEffect, useState } from "react";

import { HIGHLIGHTER_COLORS, PEN_COLORS, type Tool } from "./annotations";

const TOOLS: { id: Tool; label: string; icon: string }[] = [
  { id: "read", label: "Read (no drawing)", icon: "M5 3l14 8-6 2-2 6z" },
  { id: "pen", label: "Pen", icon: "M4 20l4-1 10-10-3-3L5 16l-1 4z" },
  { id: "highlighter", label: "Highlighter", icon: "M9 15l-4 4h6l1-1M14 4l6 6-8 8-6-6 8-8z" },
  { id: "eraser", label: "Eraser (removes your marks only)", icon: "M8 20h12M4 15l9-9 6 6-6 6H8l-4-3z" },
];

const COLOR_NAMES: Record<string, string> = {
  "#12302b": "dark green ink",
  "#dc2626": "red",
  "#2563eb": "blue",
  "#facc15": "yellow",
  "#4ade80": "green",
  "#f472b6": "pink",
  "#60a5fa": "light blue",
};

function Icon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  );
}

/** Student annotation tools for the whiteboard (also reusable by the P05 practice workspace). */
export function BoardToolbar({
  tool,
  onToolChange,
  color,
  onColorChange,
  canUndo,
  onUndo,
  hasMarks,
  onClear,
}: {
  tool: Tool;
  onToolChange: (tool: Tool) => void;
  color: string;
  onColorChange: (color: string) => void;
  canUndo: boolean;
  onUndo: () => void;
  hasMarks: boolean;
  onClear: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const palette = tool === "highlighter" ? HIGHLIGHTER_COLORS : tool === "pen" ? PEN_COLORS : null;

  // The "are you sure?" state expires after a few seconds.
  useEffect(() => {
    if (!confirming) return;
    const id = window.setTimeout(() => setConfirming(false), 4000);
    return () => window.clearTimeout(id);
  }, [confirming]);

  const btn =
    "grid size-8 place-items-center rounded-lg transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-teal-600 disabled:cursor-not-allowed disabled:opacity-40";

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div role="toolbar" aria-label="Annotation tools" className="flex items-center gap-0.5 rounded-xl border border-border bg-surface p-0.5">
        {TOOLS.map((t) => (
          <button
            key={t.id}
            type="button"
            aria-pressed={tool === t.id}
            aria-label={t.label}
            title={t.label}
            onClick={() => onToolChange(t.id)}
            className={`${btn} ${tool === t.id ? "bg-teal-700 text-white dark:bg-teal-400 dark:text-teal-950" : "text-muted hover:bg-border/50 hover:text-foreground"}`}
          >
            <Icon d={t.icon} />
          </button>
        ))}
      </div>

      {palette && (
        <div role="radiogroup" aria-label={tool === "pen" ? "Pen colour" : "Highlighter colour"} className="flex items-center gap-1">
          {palette.map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={color === c}
              aria-label={COLOR_NAMES[c] ?? c}
              title={COLOR_NAMES[c] ?? c}
              onClick={() => onColorChange(c)}
              className={`size-6 rounded-full border-2 transition-transform focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-teal-600 ${
                color === c ? "scale-110 border-foreground" : "border-white shadow-sm dark:border-surface"
              }`}
              style={{ backgroundColor: c }}
            />
          ))}
        </div>
      )}

      <div className="flex items-center gap-0.5">
        <button type="button" onClick={onUndo} disabled={!canUndo} aria-label="Undo my last mark" title="Undo" className={`${btn} text-muted hover:bg-border/50 hover:text-foreground`}>
          <Icon d="M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3" />
        </button>
        <button
          type="button"
          disabled={!hasMarks && !confirming}
          onClick={() => {
            if (confirming) {
              onClear();
              setConfirming(false);
            } else {
              setConfirming(true);
            }
          }}
          className={`rounded-lg px-2 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
            confirming ? "bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-200" : "text-muted hover:bg-border/50 hover:text-foreground"
          }`}
        >
          {confirming ? "Tap again to clear" : "Clear my notes"}
        </button>
      </div>
    </div>
  );
}
