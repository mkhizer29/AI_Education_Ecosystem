"use client";

import { useState } from "react";

import type { PaperQuestion } from "@/lib/api/types";

import {
  clearPage,
  HIGHLIGHT_COLORS,
  PEN_COLORS,
  redo,
  undo,
  type InkTool,
  type Layer,
  type Mark,
} from "./ink-model";
import { renderSnapshotPng, type Pen } from "./ink-layer";
import type { PaperInkController } from "./use-paper-ink";

const TOOLS: { tool: InkTool; label: string; icon: string }[] = [
  { tool: "read", label: "Select / scroll", icon: "☝" },
  { tool: "pen", label: "Pen", icon: "✎" },
  { tool: "highlighter", label: "Highlighter", icon: "▍" },
  { tool: "underline", label: "Underline", icon: "U̲" },
  { tool: "text", label: "Text note", icon: "T" },
  { tool: "eraser", label: "Eraser", icon: "⌫" },
];

const LAYERS: { layer: Layer; label: string }[] = [
  { layer: "ink", label: "Ink" },
  { layer: "highlight", label: "Highlights" },
  { layer: "notes", label: "Notes" },
];

const chip =
  "grid h-8 min-w-8 place-items-center rounded-full border px-2 text-sm font-semibold transition disabled:opacity-40";

export function InkToolbar({
  page,
  pen,
  onPen,
  hidden,
  onToggleLayer,
  ink,
  question,
  onSent,
  canSend = true,
}: {
  page: number;
  pen: Pen;
  onPen: (pen: Pen) => void;
  hidden: ReadonlySet<Layer>;
  onToggleLayer: (layer: Layer) => void;
  ink: PaperInkController;
  /** The question the working belongs to (chosen by the workspace), if known. */
  question: (marks: readonly Mark[]) => PaperQuestion | null;
  /** Called after a snapshot is sent, e.g. to check the working (E03). */
  onSent?: (snapshotId: string, question: PaperQuestion | null) => void;
  /** E05: false while checking is off (an exam in progress, or guided with feedback off). */
  canSend?: boolean;
}) {
  const state = ink.pageInk(page);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const colors = pen.tool === "highlighter" ? HIGHLIGHT_COLORS : PEN_COLORS;

  const pick = (tool: InkTool) => {
    const palette: readonly string[] = tool === "highlighter" ? HIGHLIGHT_COLORS : PEN_COLORS;
    onPen({ tool, color: palette.includes(pen.color) ? pen.color : palette[0] });
  };

  const send = async () => {
    setSending(true);
    setSent(null);
    setFailed(null);
    try {
      const target = question(state.marks);
      const snapshot = await ink.submitSnapshot(
        page,
        target?.paper_question_id ?? null,
        renderSnapshotPng(page, state.marks),
      );
      setSent(`Sent page ${snapshot.page}${target ? ` (question ${target.number})` : ""} for checking.`);
      onSent?.(snapshot.snapshot_id, target);
    } catch (err) {
      setFailed(err instanceof Error ? err.message : String(err));
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2" role="toolbar" aria-label="Annotation tools">
      {TOOLS.map(({ tool, label, icon }) => (
        <button
          key={tool}
          type="button"
          aria-label={label}
          aria-pressed={pen.tool === tool}
          title={label}
          onClick={() => pick(tool)}
          className={`${chip} ${pen.tool === tool ? "border-brand-500 bg-brand-500 text-white" : "border-border bg-[var(--surface)]"}`}
        >
          {icon}
        </button>
      ))}

      {pen.tool !== "read" && pen.tool !== "eraser" && (
        <span className="flex items-center gap-1" role="radiogroup" aria-label="Colour">
          {colors.map((color) => (
            <button
              key={color}
              type="button"
              role="radio"
              aria-checked={pen.color === color}
              aria-label={`Colour ${color}`}
              onClick={() => onPen({ ...pen, color })}
              className={`size-6 rounded-full ring-offset-2 ${pen.color === color ? "ring-2 ring-brand-500" : ""}`}
              style={{ background: color }}
            />
          ))}
        </span>
      )}

      <span className="mx-1 h-6 w-px bg-border" aria-hidden />
      <button type="button" className={`${chip} border-border`} onClick={() => ink.update(page, undo)} disabled={!state.undo.length} aria-label="Undo">
        ↶
      </button>
      <button type="button" className={`${chip} border-border`} onClick={() => ink.update(page, redo)} disabled={!state.redo.length} aria-label="Redo">
        ↷
      </button>
      <button type="button" className={`${chip} border-border`} onClick={() => ink.update(page, clearPage)} disabled={!state.marks.length}>
        Clear page
      </button>

      <span className="mx-1 h-6 w-px bg-border" aria-hidden />
      {LAYERS.map(({ layer, label }) => (
        <label key={layer} className="flex items-center gap-1 text-xs">
          <input type="checkbox" checked={!hidden.has(layer)} onChange={() => onToggleLayer(layer)} />
          {label}
        </label>
      ))}

      <span className="ml-auto flex items-center gap-2">
        <InkStatusText ink={ink} />
        {canSend && (
        <button
          type="button"
          onClick={() => void send()}
          disabled={sending || !state.marks.length || ink.status.kind === "conflict"}
          className="rounded-full border border-brand-400 px-3 py-1 text-sm font-semibold text-brand-700 disabled:opacity-40 dark:text-brand-200"
        >
          {sending ? "Sending…" : "Send my working"}
        </button>
        )}
      </span>
      {(sent || failed) && (
        <p role={failed ? "alert" : "status"} className={`w-full text-xs ${failed ? "text-red-700" : "text-emerald-700 dark:text-emerald-300"}`}>
          {failed ?? sent}
        </p>
      )}
    </div>
  );
}

function InkStatusText({ ink }: { ink: PaperInkController }) {
  const { status } = ink;
  if (status.kind === "conflict") {
    return (
      <span role="alert" className="text-xs text-amber-800 dark:text-amber-200">
        Page {status.page} marks changed in another tab ·{" "}
        <button type="button" className="font-semibold underline" onClick={() => void ink.reload()}>
          Load latest
        </button>
      </span>
    );
  }
  if (status.kind === "error") {
    return (
      <span role="alert" className="text-xs text-red-700">
        {ink.loadError ? "Couldn't load your marks" : "Marks not saved"} ·{" "}
        <button type="button" className="font-semibold underline" onClick={() => void ink.reload()}>
          Reload
        </button>
      </span>
    );
  }
  const text = { idle: "", loading: "Loading marks…", saved: "Marks saved", unsaved: "Saving marks…", saving: "Saving marks…" }[status.kind];
  return <span className="hidden text-xs text-muted sm:inline">{text}</span>;
}
