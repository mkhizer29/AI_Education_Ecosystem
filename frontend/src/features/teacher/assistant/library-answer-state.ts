/**
 * Pure rules for showing whole-library answers (T02). No runtime imports so `npm test` can run them.
 */
import type { LibraryAnswer, LibrarySource } from "@/lib/api/types";

/** General starters that fit any subject. */
export const LIBRARY_SUGGESTIONS = [
  "What have I covered?",
  "Which worksheets have I added?",
  "Maine kya kya samjhaya hai?",
] as const;

export type SupportNote = { tone: "warning" | "caution"; text: string } | null;

/** What to tell the teacher about how well an answer is supported. Null = clearly stated. */
export function supportNote(answer: Pick<LibraryAnswer, "answerable" | "support" | "sources">): SupportNote {
  if (!answer.answerable) return { tone: "warning", text: "Not found in the material searched" };
  if (answer.sources.length > 0 && answer.sources.every((s) => s.uncertain)) {
    return { tone: "caution", text: "Based on unclear audio: please check the recording" };
  }
  if (answer.support === "inferred") return { tone: "caution", text: "Implied by your material, not stated directly" };
  return null;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** "Searched 2 recordings and 3 documents. 1 item couldn't be searched (no readable text)." */
export function coverageText(answer: Pick<LibraryAnswer, "coverage">): string {
  const c = answer.coverage;
  const searched = [
    c.recordings_searched > 0 && plural(c.recordings_searched, "recording"),
    c.documents_searched > 0 && plural(c.documents_searched, "document"),
  ].filter(Boolean);
  const parts = [`${c.partial ? "Looked at a sample of" : "Searched"} ${searched.join(" and ")}.`];
  if (c.not_searchable > 0) {
    parts.push(`${plural(c.not_searchable, "item")} couldn't be searched (not processed or no readable text).`);
  }
  return parts.join(" ");
}

/** Where a source opens: the transcript line, or the highlighted passage in the library. */
export function sourceHref(source: LibrarySource): string {
  if (source.kind === "transcript") {
    const params = new URLSearchParams({
      recording: source.recording_id ?? "",
      tab: "transcript",
      view: "original",
      segment: source.segment_id ?? "",
    });
    return `/teacher/analysis?${params.toString()}`;
  }
  const params = new URLSearchParams({ item: source.document_id ?? "", passage: source.passage_id ?? "" });
  return `/teacher/library?${params.toString()}`;
}

export function sourceKey(source: LibrarySource): string {
  return (source.segment_id ?? source.passage_id) as string;
}

/** Link that opens the whole-library chat limited to one item. */
export function askItemHref(itemId: string): string {
  return `/teacher/assistant?scope=library&item=${encodeURIComponent(itemId)}`;
}

/** One conversation per combination of filters. */
export function scopeKey(scope: { classId: string; topicId: string; itemId: string }): string {
  return `library:${scope.classId || "-"}:${scope.topicId || "-"}:${scope.itemId || "-"}`;
}

type Params = { get(name: string): string | null };

/** Scope from the page URL. Malformed IDs are ignored, never sent to the API. */
export function parseScope(params: Params) {
  const id = (name: string, pattern: RegExp) => {
    const value = params.get(name) ?? "";
    return pattern.test(value) ? value : "";
  };
  return {
    classId: id("class", /^cls_[a-z0-9_]+$/),
    topicId: id("topic", /^topic_[a-z0-9_]+$/),
    itemId: id("item", /^(rec|doc)_[a-z0-9_]+$/),
  };
}
