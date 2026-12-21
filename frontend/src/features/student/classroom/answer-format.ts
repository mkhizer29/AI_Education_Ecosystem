/**
 * Turns what the student did in an answer widget into the message text the engine marks, and
 * decides which widget a question gets. Pure: no React, no marking (only the server marks).
 */
import type { QuestionInteraction, TutorQuestion } from "@/lib/api/types";

export type WidgetKind = QuestionInteraction["kind"];

/** The widget for a question; derived from its answer format when the server didn't say. */
export function widgetFor(question: TutorQuestion): WidgetKind {
  const kind = question.interaction?.kind;
  if (kind === "label_diagram" || kind === "graph_point") {
    return question.interaction?.visual ? kind : question.answer_format === "values" ? "values" : "choice";
  }
  if (kind) return kind;
  switch (question.answer_format) {
    case "choice":
      return isTwoWay(question.choices ?? []) ? "true_false" : "choice";
    case "equation":
      return "equation";
    case "values":
      return "values";
    case "number":
      return "number";
    default:
      return "short_text";
  }
}

export function isTwoWay(choices: readonly string[]): boolean {
  const pair = choices.map((c) => c.trim().toLowerCase()).sort().join("/");
  return pair === "no/yes" || pair === "false/true";
}

/** The question without the "A. ..." option lines: the options are buttons on the board. */
export function questionText(question: TutorQuestion): string {
  const choices = question.choices ?? [];
  if (choices.length === 0) return question.prompt.trim();
  const options = new Set(choices.map((c, i) => `${"ABCDEF"[i]}. ${c}`.trim()));
  return question.prompt
    .split("\n")
    .filter((line) => !options.has(line.trim()))
    .join("\n")
    .trim();
}

/** A spoken line without the "A. ... B. ..." list that follows a choice question. */
export function withoutOptions(text: string, choices: readonly string[]): string {
  if (choices.length < 2) return text;
  const list = choices.map((c, i) => `${"ABCDEF"[i]}. ${c}`).join(" ");
  const at = text.lastIndexOf(list);
  return at < 0 ? text : text.slice(0, at).trim();
}

/** A number as a student types it: "3", "-2.5", "3/4", "−4", "1,200". Null if it isn't one. */
export function readNumber(text: string): string | null {
  const clean = text.replace(/[−–—]/g, "-").replace(/,/g, "").replace(/\s+/g, "");
  return /^[-+]?(\d+(\.\d+)?|\.\d+)(\/\d+(\.\d+)?)?$/.test(clean) ? clean.replace(/^\+/, "") : null;
}

/** "y = 3" for a one-unknown question, "3 cm" style questions stay plain numbers. */
export function numberAnswer(value: string, variables: readonly string[]): string | null {
  const n = readNumber(value.replace(/^\s*[a-z]\s*=\s*/i, ""));
  if (n === null) return null;
  return variables.length === 1 ? `${variables[0]} = ${n}` : n;
}

/** "x = 3, y = -1" from the filled boxes. A partly filled answer is allowed: it earns feedback. */
export function valuesAnswer(values: Readonly<Record<string, string>>, variables: readonly string[]): string | null {
  const parts: string[] = [];
  for (const v of variables) {
    const raw = (values[v] ?? "").trim();
    if (!raw) continue;
    const n = readNumber(raw);
    if (n === null) return null;
    parts.push(`${v} = ${n}`);
  }
  return parts.length > 0 ? parts.join(", ") : null;
}

export function looksLikeEquation(text: string): boolean {
  const sides = text.split("=");
  return sides.length === 2 && sides.every((s) => /[a-z0-9]/i.test(s));
}

/** LaTeX for a live preview of a typed equation. */
export function previewLatex(text: string): string {
  return text
    .replace(/[−–—]/g, "-")
    .replace(/\*/g, "\\times ")
    .replace(/(\d+|[a-z])\s*\/\s*(\d+|[a-z])/gi, "\\frac{$1}{$2}")
    .replace(/[#$%&_{}~^\\](?![a-z]|$)/g, (c) => (c === "{" || c === "}" ? c : ""));
}

/** "x = 2, y = -1" for a point clicked on a graph. */
export function pointAnswer(point: { x: number; y: number }): string {
  return `x = ${point.x}, y = ${point.y}`;
}
