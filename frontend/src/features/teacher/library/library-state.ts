/**
 * Pure rules for the content library UI (T01): labels, deep links and URL filters.
 * Kept free of runtime imports so `npm test` can exercise it directly.
 */
import type {
  DocumentCategory,
  DocumentPassage,
  LibraryCategory,
  LibraryItem,
  LibraryMatch,
  LibraryStatus,
  LocatorType,
} from "@/lib/api/types";

export const PAGE_SIZE = 25;

export const DOCUMENT_CATEGORIES: DocumentCategory[] = ["notes", "slides", "worksheet", "reference", "other"];
export const LIBRARY_CATEGORIES: LibraryCategory[] = ["recording", ...DOCUMENT_CATEGORIES];

export const CATEGORY_LABEL: Record<LibraryCategory, string> = {
  recording: "Recordings",
  notes: "Notes",
  slides: "Slides",
  worksheet: "Worksheets",
  reference: "Reference",
  other: "Other",
};

/** One item's category ("Worksheet"), as opposed to the filter label ("Worksheets"). */
export const CATEGORY_NAME: Record<LibraryCategory, string> = {
  ...CATEGORY_LABEL,
  recording: "Recording",
  worksheet: "Worksheet",
};

export const LIBRARY_STATUSES: LibraryStatus[] = ["uploaded", "processing", "ready", "failed"];

export const STATUS_LABEL: Record<LibraryStatus, string> = {
  uploaded: "Not processed",
  processing: "Processing",
  ready: "Ready",
  failed: "Failed",
};

const LOCATOR_NAME: Record<LocatorType, string> = { page: "Page", slide: "Slide", section: "Section" };

export function locatorLabel(type: LocatorType, number: number): string {
  return `${LOCATOR_NAME[type]} ${number}`;
}

/** "12 pages", "1 slide"; "Not read yet" while there is no count. */
export function unitCountLabel(type: LocatorType, count: number | null | undefined): string {
  if (count == null) return "Not read yet";
  return `${count} ${type}${count === 1 ? "" : "s"}`;
}

export function itemId(item: Pick<LibraryItem, "recording_id" | "document_id">): string {
  return (item.document_id ?? item.recording_id) as string;
}

/** Where a search match opens: the transcript line, or the passage inside the library. */
export function matchHref(item: LibraryItem, match: LibraryMatch, libraryHref: (id: string, passage: string) => string) {
  if (match.kind === "transcript") {
    return `/teacher/analysis?recording=${item.recording_id}&tab=transcript&segment=${match.segment_id}`;
  }
  return libraryHref(itemId(item), match.passage_id as string);
}

/** Link to the original file. `page` opens a PDF at that page; `startMs` starts media there. */
export function fileHref(
  apiBase: string,
  id: string,
  teacherId: string,
  at: { page?: number; startMs?: number } = {},
): string {
  const url = `${apiBase}/api/v1/teacher/library/items/${encodeURIComponent(id)}/file?teacher_id=${encodeURIComponent(teacherId)}`;
  if (at.page) return `${url}#page=${at.page}`;
  if (at.startMs) return `${url}#t=${Math.floor(at.startMs / 1000)}`;
  return url;
}

export type LibraryFilters = {
  q: string;
  category: LibraryCategory | "";
  topicId: string;
  classId: string;
  status: LibraryStatus | "";
  offset: number;
};

type Params = { get(name: string): string | null };

function oneOf<T extends string>(value: string | null, allowed: readonly T[]): T | "" {
  return allowed.includes(value as T) ? (value as T) : "";
}

/** Filters from the page URL. Unknown or malformed values are ignored, never sent to the API. */
export function parseFilters(params: Params): LibraryFilters {
  const id = (name: string, prefix: string) => {
    const value = params.get(name) ?? "";
    return new RegExp(`^${prefix}_[a-z0-9_]+$`).test(value) ? value : "";
  };
  const offset = Number(params.get("offset"));
  return {
    q: (params.get("q") ?? "").slice(0, 200),
    category: oneOf(params.get("category"), LIBRARY_CATEGORIES),
    topicId: id("topic", "topic"),
    classId: id("class", "cls"),
    status: oneOf(params.get("status"), LIBRARY_STATUSES),
    offset: Number.isInteger(offset) && offset > 0 ? offset : 0,
  };
}

/** Query string with a change applied. Changing a filter goes back to the first page of results. */
export function withParam(current: string, name: string, value: string): string {
  const next = new URLSearchParams(current);
  if (value) next.set(name, value);
  else next.delete(name);
  if (name !== "item" && name !== "passage" && name !== "offset") next.delete("offset");
  if (name !== "passage") next.delete("passage");
  return next.toString();
}

export function hasFilters(f: LibraryFilters): boolean {
  return Boolean(f.q || f.category || f.topicId || f.classId || f.status);
}

export type PassageGroup = { number: number; heading: string | null; passages: DocumentPassage[] };

/** Passages of the same page, slide or section shown together, in reading order. */
export function groupPassages(passages: DocumentPassage[]): PassageGroup[] {
  const groups: PassageGroup[] = [];
  for (const p of passages) {
    const last = groups.at(-1);
    if (last && last.number === p.number) last.passages.push(p);
    else groups.push({ number: p.number, heading: p.heading ?? null, passages: [p] });
  }
  return groups;
}
