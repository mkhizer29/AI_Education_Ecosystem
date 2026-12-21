/**
 * Pure helpers for the past-paper workspace (E01, FYP-28): page and zoom limits, the question
 * map, unsaved-answer tracking and how a paper's source is described. No React, so they are
 * unit-tested directly.
 */
import type { PaperAnswer, PaperQuestion, PaperSource } from "@/lib/api/types";

export const ZOOM_STEPS = [50, 75, 100, 125, 150, 200, 250, 300] as const;
export const MIN_ZOOM = ZOOM_STEPS[0];
export const MAX_ZOOM = ZOOM_STEPS[ZOOM_STEPS.length - 1];

export function clampPage(page: number, pageCount: number): number {
  if (!Number.isFinite(page)) return 1;
  return Math.min(Math.max(1, Math.round(page)), Math.max(1, pageCount));
}

export function zoomIn(zoom: number): number {
  return ZOOM_STEPS.find((step) => step > zoom) ?? MAX_ZOOM;
}

export function zoomOut(zoom: number): number {
  return [...ZOOM_STEPS].reverse().find((step) => step < zoom) ?? MIN_ZOOM;
}

export function questionsOnPage(questions: PaperQuestion[], page: number): PaperQuestion[] {
  return questions.filter((q) => q.page === page);
}

/** The question a page "belongs to" for the panel: the first that starts on or before it. */
export function questionForPage(questions: PaperQuestion[], page: number): PaperQuestion | null {
  let current: PaperQuestion | null = null;
  for (const q of questions) {
    if (q.page <= page) current = q;
  }
  return current;
}

export type Drafts = Record<string, string>;

export function draftsFromAnswers(answers: PaperAnswer[]): Drafts {
  return Object.fromEntries(answers.map((a) => [a.paper_question_id, a.text]));
}

/** Answers that differ from what the server last confirmed (cleared answers send ""). */
export function changedAnswers(
  drafts: Drafts,
  saved: Drafts,
): { paper_question_id: string; text: string }[] {
  const ids = new Set([...Object.keys(drafts), ...Object.keys(saved)]);
  const changed: { paper_question_id: string; text: string }[] = [];
  for (const id of ids) {
    const draft = (drafts[id] ?? "").trim() ? (drafts[id] ?? "") : "";
    const confirmed = saved[id] ?? "";
    if (draft !== confirmed) changed.push({ paper_question_id: id, text: draft });
  }
  return changed;
}

export function answeredCount(drafts: Drafts): number {
  return Object.values(drafts).filter((text) => text.trim()).length;
}

export type SaveStatus =
  | { kind: "saved"; at: string | null }
  | { kind: "unsaved" }
  | { kind: "saving" }
  | { kind: "conflict" }
  | { kind: "error"; message: string };

export function describeSaveStatus(status: SaveStatus): string {
  switch (status.kind) {
    case "saved":
      return status.at ? `Saved ${formatTime(status.at)}` : "All changes saved";
    case "unsaved":
      return "Unsaved changes";
    case "saving":
      return "Saving…";
    case "conflict":
      return "Changed in another tab";
    case "error":
      return "Not saved";
  }
}

function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

/** How a paper's source and license are shown to students. */
export function describeSource(source: PaperSource): { badge: string; detail: string } {
  if (source.kind === "original") {
    return {
      badge: "Original paper",
      detail: `Written by ${source.attribution}. Not an exam board paper.`,
    };
  }
  const badge = source.kind === "licensed" ? "Licensed paper" : "Used with permission";
  const license = source.license ? ` · ${source.license}` : "";
  return { badge, detail: `© ${source.attribution}${license}` };
}

/**
 * Which question a page's working belongs to (E02 snapshots): the only question on the page,
 * or the one whose region holds most of the marked points (regions are fractions of the page
 * height; points are page units with the given page height). Null when it can't be told.
 */
export function questionForMarks(
  questions: PaperQuestion[],
  page: number,
  points: readonly (readonly [number, number])[],
  pageHeight: number,
): PaperQuestion | null {
  const onPage = questionsOnPage(questions, page);
  if (onPage.length <= 1) return onPage[0] ?? null;
  let best: PaperQuestion | null = null;
  let bestCount = 0;
  for (const q of onPage) {
    if (!q.region) continue;
    const top = q.region.top * pageHeight;
    const bottom = q.region.bottom * pageHeight;
    const count = points.filter(([, y]) => y >= top && y <= bottom).length;
    if (count > bestCount) {
      best = q;
      bestCount = count;
    }
  }
  return best;
}
