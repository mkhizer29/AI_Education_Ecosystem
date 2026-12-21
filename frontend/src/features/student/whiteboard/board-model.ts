/**
 * Deterministic processor for the AI instructor's whiteboard actions (P04).
 *
 * The backend (P02) returns `whiteboard_actions` on each instructor message. Action IDs
 * (`wb_001`, ...) are only unique WITHIN a message, so every item here is identified by
 * `${message_id}:${action_id}`, and a highlight only targets an item from its own message.
 *
 * `buildTimeline` turns the conversation into one ordered list of valid operations;
 * `boardAt(timeline, n)` replays the first `n` of them. Replaying the same messages always
 * gives the same board, so a restored session reconstructs exactly what was taught.
 */
import type { ChatMessage, WhiteboardAction } from "@/lib/api/types";

import { activePart, isVisualType, parseVisual, type DrawFigureSpec, type VisualSpec } from "./visuals/registry";

export type HighlightColor = "yellow" | "green" | "red" | "blue";
/** Revision-note layout of a written line: a section heading or a bullet point. */
export type NoteStyle = "heading" | "bullet";
const COLORS: readonly HighlightColor[] = ["yellow", "green", "red", "blue"];

export type BoardOp =
  | { kind: "math"; key: string; messageId: string; latex: string; label: string | null }
  | { kind: "text"; key: string; messageId: string; text: string; style?: NoteStyle }
  | { kind: "highlight"; key: string; messageId: string; targetKey: string; color: HighlightColor; note: string | null }
  | { kind: "clear"; key: string; messageId: string }
  /** PROPOSED contract extension (plot_function, draw_geometry): see docs/proposals. */
  | { kind: "visual"; key: string; messageId: string; spec: VisualSpec };

export type BoardItem = {
  key: string;
  messageId: string;
  kind: "math" | "text" | "visual";
  spec?: VisualSpec;
  latex?: string;
  label?: string | null;
  text?: string;
  style?: NoteStyle;
  highlight: { color: HighlightColor; note: string | null } | null;
};

const itemKey = (messageId: string, actionId: string) => `${messageId}:${actionId}`;
const nonEmpty = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";

/** Validate one action from the API; unknown types or malformed fields return null. */
export function toOp(messageId: string, action: unknown): BoardOp | null {
  if (typeof action !== "object" || action === null) return null;
  const a = action as Partial<WhiteboardAction> & Record<string, unknown>;
  if (!nonEmpty(a.action_id)) return null;
  const key = itemKey(messageId, a.action_id);
  switch (a.type) {
    case "write_math":
      return nonEmpty(a.latex)
        ? { kind: "math", key, messageId, latex: a.latex, label: nonEmpty(a.label) ? a.label : null }
        : null;
    case "write_text":
      if (!nonEmpty(a.text)) return null;
      return a.style === "heading" || a.style === "bullet"
        ? { kind: "text", key, messageId, text: a.text, style: a.style }
        : { kind: "text", key, messageId, text: a.text };
    case "highlight":
      if (!nonEmpty(a.target_action_id)) return null;
      return {
        kind: "highlight",
        key,
        messageId,
        targetKey: itemKey(messageId, a.target_action_id),
        color: COLORS.includes(a.color as HighlightColor) ? (a.color as HighlightColor) : "yellow",
        note: nonEmpty(a.note) ? a.note : null,
      };
    case "clear":
      return { kind: "clear", key, messageId };
    default: {
      // Registered visual types (proposed extension) are validated by their renderer;
      // anything else is ignored, never rendered or executed.
      if (!isVisualType(a.type)) return null;
      const spec = parseVisual(a);
      return spec ? { kind: "visual", key, messageId, spec } : null;
    }
  }
}

/** All valid operations from the instructor's messages, in conversation order, deduplicated. */
export function buildTimeline(messages: readonly ChatMessage[]): BoardOp[] {
  const seen = new Set<string>();
  const ops: BoardOp[] = [];
  for (const message of messages) {
    if (message.role !== "instructor") continue;
    for (const action of message.whiteboard_actions ?? []) {
      const op = toOp(message.message_id, action);
      if (!op || seen.has(op.key)) continue;
      seen.add(op.key);
      ops.push(op);
    }
  }
  return ops;
}

/** The figure on the board that a `draw_figure` layer adds to (same message), if any. */
function layerTarget(items: readonly BoardItem[], op: Extract<BoardOp, { kind: "visual" }>): BoardItem | undefined {
  if (op.spec.type !== "draw_figure" || !op.spec.layer_of) return undefined;
  const key = itemKey(op.messageId, op.spec.layer_of);
  return items.find((item) => item.key === key && item.spec?.type === "draw_figure");
}

function addLayer(base: DrawFigureSpec, layer: DrawFigureSpec): DrawFigureSpec {
  const ids = new Set(layer.parts.map((p) => p.id));
  const parts = [...base.parts.filter((p) => !ids.has(p.id)), ...layer.parts].slice(0, 40);
  return { ...base, parts, active: activePart(layer.parts) ?? base.active };
}

/**
 * Key of the item the tutor is working on after `upTo` operations: the newest line written, the
 * item just highlighted, or the figure that just got a new layer. Null after a clear.
 */
export function activeKeyAt(timeline: readonly BoardOp[], upTo: number = timeline.length): string | null {
  const end = Math.max(0, Math.min(upTo, timeline.length));
  if (end === 0) return null;
  const op = timeline[end - 1];
  if (op.kind === "clear") return null;
  if (op.kind === "highlight") return op.targetKey;
  if (op.kind === "visual" && op.spec.type === "draw_figure" && op.spec.layer_of) {
    const items = boardAt(timeline, end);
    return layerTarget(items, op)?.key ?? op.key;
  }
  return op.key;
}

/**
 * Where each "page" of the board ends: how many operations to replay to see the board just before
 * it was cleared, and finally the board as it is now. Empty pages are left out.
 */
export function boardPages(timeline: readonly BoardOp[]): number[] {
  const ends: number[] = [];
  let written = false;
  timeline.forEach((op, i) => {
    if (op.kind === "clear") {
      if (written) ends.push(i);
      written = false;
    } else {
      written = true;
    }
  });
  if (written || ends.length === 0) ends.push(timeline.length);
  return ends;
}

/** The board after replaying the first `upTo` operations. */
export function boardAt(timeline: readonly BoardOp[], upTo: number = timeline.length): BoardItem[] {
  let items: BoardItem[] = [];
  const end = Math.max(0, Math.min(upTo, timeline.length));
  for (let i = 0; i < end; i++) {
    const op = timeline[i];
    switch (op.kind) {
      case "math":
        items.push({ key: op.key, messageId: op.messageId, kind: "math", latex: op.latex, label: op.label, highlight: null });
        break;
      case "text":
        items.push({ key: op.key, messageId: op.messageId, kind: "text", text: op.text, style: op.style, highlight: null });
        break;
      case "highlight":
        items = items.map((item) =>
          item.key === op.targetKey ? { ...item, highlight: { color: op.color, note: op.note } } : item,
        );
        break;
      case "visual": {
        const base = layerTarget(items, op);
        if (base) {
          items = items.map((item) => (item === base ? { ...item, spec: addLayer(item.spec as DrawFigureSpec, op.spec as DrawFigureSpec) } : item));
        } else {
          items.push({ key: op.key, messageId: op.messageId, kind: "visual", spec: op.spec, highlight: null });
        }
        break;
      }
      case "clear":
        items = []; // AI content only — student annotations live elsewhere
        break;
    }
  }
  return items;
}
