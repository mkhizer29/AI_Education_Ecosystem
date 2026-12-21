/**
 * Pure rules for the bilingual transcript views. No runtime imports so `npm test` can run them.
 * `original` is the verbatim transcription; `mixed` and `english` are derived display versions.
 */
import type { TranscriptViewMode, TranscriptViewSegment } from "@/lib/api/types";

export const DEFAULT_VIEW_MODE: TranscriptViewMode = "mixed";
export const VIEW_POLL_INTERVAL_MS = 3000;

export const VIEW_MODES: ReadonlyArray<{ id: TranscriptViewMode; label: string; note: string }> = [
  {
    id: "mixed",
    label: "English + Roman Urdu",
    note: "English as spoken; Urdu written in Roman Urdu. Converted lines are marked.",
  },
  {
    id: "english",
    label: "English only",
    note: "English as spoken; Urdu translated into English. Translations are not quotes: open “Original” to see what was said.",
  },
  {
    id: "original",
    label: "Original",
    note: "Exactly as the speech-to-text model wrote it (Urdu may appear in Urdu script). Summary quotes come from this text.",
  },
];

export function parseViewMode(value: string | null | undefined): TranscriptViewMode {
  return VIEW_MODES.some((m) => m.id === value) ? (value as TranscriptViewMode) : DEFAULT_VIEW_MODE;
}

export function shouldPollView(status: string | undefined): boolean {
  return status === "generating";
}

/** Short tag for a converted line, or null when the line is shown exactly as transcribed. */
export function transformationTag(segment: Pick<TranscriptViewSegment, "transformation">): string | null {
  if (segment.transformation === "transliterated") return "Roman Urdu";
  if (segment.transformation === "translated") return "Translated";
  return null;
}

/** Search matches the displayed text and the original transcription. */
export function matchesSearch(segment: Pick<TranscriptViewSegment, "text" | "original_text">, term: string): boolean {
  const needle = term.trim().toLowerCase();
  if (!needle) return true;
  return segment.text.toLowerCase().includes(needle) || segment.original_text.toLowerCase().includes(needle);
}
