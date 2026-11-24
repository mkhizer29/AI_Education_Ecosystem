/**
 * Pure rules for the Virtual TA chat (P09). No runtime imports so `npm test` can run them.
 */
import type { RecordingStatus } from "@/lib/api/types";

export const MAX_QUESTION_LENGTH = 2000;

/** Generic, language-mixed starters that work for any lecture (not tied to one subject). */
export const SUGGESTIONS = [
  "What did I cover in this lecture?",
  "What examples did I use?",
  "Did I give any homework?",
  "Maine is lecture mein kya samjhaya tha?",
] as const;

/** The backend answers only from a fully processed recording. */
export function canAsk(status: RecordingStatus): boolean {
  return status === "ready";
}

/** Link that opens the original transcript at one segment (used from the standalone TA page). */
export function evidenceHref(recordingId: string, segmentId: string): string {
  const params = new URLSearchParams({ recording: recordingId, tab: "transcript", view: "original", segment: segmentId });
  return `/teacher/analysis?${params.toString()}`;
}

export function isSendable(draft: string, pending: boolean): boolean {
  const text = draft.trim();
  return !pending && text.length > 0 && text.length <= MAX_QUESTION_LENGTH;
}
