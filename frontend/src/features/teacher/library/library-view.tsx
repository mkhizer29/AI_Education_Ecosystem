"use client";

import { ChevronLeft, ChevronRight, Clock, FilePlus2, FileText, LibraryBig, RefreshCw, ScanText, Search, SearchX } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import type { LibraryDocument, LibraryItem, LibraryMatch } from "@/lib/api/types";
import { API_BASE_URL } from "@/lib/config";
import { Button, ButtonLink } from "../components/button";
import { Card } from "../components/card";
import { EmptyState } from "../components/empty-state";
import { inputClass, selectClass } from "../components/field";
import { PageHeader } from "../components/page-header";
import { QueryView } from "../components/query-view";
import { SkeletonRows } from "../components/skeleton";
import { formatBytes, formatDate, formatDateTime, formatTimestamp } from "../lib/format";
import { getDocument, listLibrary } from "../lib/teacher-api";
import { useApiQuery } from "../lib/use-api-query";
import { DocumentDetail, useLibraryNames } from "./document-detail";
import { CategoryBadge, LibraryIcon, LibraryStatusBadge } from "./library-badges";
import {
  CATEGORY_LABEL,
  fileHref,
  hasFilters,
  itemId,
  LIBRARY_CATEGORIES,
  LIBRARY_STATUSES,
  locatorLabel,
  matchHref,
  PAGE_SIZE,
  parseFilters,
  STATUS_LABEL,
  withParam,
} from "./library-state";

const SEARCH_DELAY_MS = 350;

export function LibraryView() {
  const { teacherId, topics, classes } = useLibraryNames();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const filters = parseFilters(params);
  // The URL is the source of truth, so filters and the open item survive a refresh and can be shared.
  const setParam = (name: string, value: string) =>
    router.replace(`${pathname}?${withParam(params.toString(), name, value)}`, { scroll: false });
  const clear = () => router.replace(pathname, { scroll: false });

  const { q, category, topicId, classId, status, offset } = filters;
  const library = useApiQuery(
    `library:${teacherId}:${JSON.stringify([q, category, topicId, classId, status, offset])}`,
    () => listLibrary(teacherId, { q, category, topicId, classId, status, offset, limit: PAGE_SIZE }),
  );

  const chip = (active: boolean) =>
    `shrink-0 rounded-full px-3.5 py-1.5 text-[13px] font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
      active ? "bg-brand-gradient text-white shadow-soft" : "bg-white text-ink-muted ring-1 ring-brand-100 hover:text-ink"
    }`;

  return (
    <div className="space-y-7">
      <PageHeader
        eyebrow="Library"
        title="Content library"
        description="Your recordings, notes, slides and worksheets in one place. Search looks inside transcripts and documents."
        actions={
          <>
            <Button
              variant="ghost"
              icon={<RefreshCw className="size-4" aria-hidden />}
              onClick={library.reload}
              disabled={library.status === "loading"}
            >
              Refresh
            </Button>
            <ButtonLink href="/teacher/library/new" icon={<FilePlus2 className="size-4" aria-hidden />}>
              Add document
            </ButtonLink>
          </>
        }
      />

      <div className="space-y-3">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-[1.6fr_1fr_1fr_1fr]">
          <SearchBox key={q === "" ? "empty" : "filled"} value={q} onSearch={(value) => setParam("q", value)} />
          <select
            aria-label="Topic"
            value={topicId}
            onChange={(e) => setParam("topic", e.target.value)}
            className={selectClass}
          >
            <option value="">All topics</option>
            {topics.map((t) => (
              <option key={t.topic_id} value={t.topic_id}>
                {t.name}
              </option>
            ))}
          </select>
          <select
            aria-label="Class"
            value={classId}
            onChange={(e) => setParam("class", e.target.value)}
            className={selectClass}
          >
            <option value="">All classes</option>
            {classes.map((c) => (
              <option key={c.class_id} value={c.class_id}>
                {c.name}
              </option>
            ))}
          </select>
          <select
            aria-label="Status"
            value={status}
            onChange={(e) => setParam("status", e.target.value)}
            className={selectClass}
          >
            <option value="">Any status</option>
            {LIBRARY_STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        </div>
        <div role="group" aria-label="Filter by category" className="flex gap-1.5 overflow-x-auto p-0.5 pb-1">
          <button type="button" aria-pressed={!category} onClick={() => setParam("category", "")} className={chip(!category)}>
            All
          </button>
          {LIBRARY_CATEGORIES.map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={category === c}
              onClick={() => setParam("category", c)}
              className={chip(category === c)}
            >
              {CATEGORY_LABEL[c]}
            </button>
          ))}
        </div>
      </div>

      <QueryView query={library} subject="Content library" loading={<SkeletonRows rows={4} label="Loading library" />}>
        {(data) =>
          data.items.length === 0 ? (
            <Card className="p-6">
              {hasFilters(filters) || offset > 0 ? (
                <EmptyState
                  icon={<SearchX className="size-5" aria-hidden />}
                  title="Nothing found"
                  description="Try fewer words or different filters. Every word you search must appear in the item."
                  action={
                    <Button variant="secondary" size="sm" onClick={clear}>
                      Clear search and filters
                    </Button>
                  }
                />
              ) : (
                <EmptyState
                  icon={<LibraryBig className="size-5" aria-hidden />}
                  title="Your library is empty"
                  description="Add notes, slides or worksheets, or upload a lesson recording."
                  action={<ButtonLink href="/teacher/library/new">Add your first document</ButtonLink>}
                />
              )}
            </Card>
          ) : (
            <Results
              items={data.items}
              total={data.total}
              offset={data.offset}
              selectedId={params.get("item")}
              passageId={params.get("passage")}
              onSelect={(id) => setParam("item", id)}
              onPage={(next) => setParam("offset", next > 0 ? String(next) : "")}
              passageHref={(id, passage) =>
                `${pathname}?${withParam(withParam(params.toString(), "item", id), "passage", passage)}`
              }
            />
          )
        }
      </QueryView>
    </div>
  );
}

function SearchBox({ value, onSearch }: { value: string; onSearch: (value: string) => void }) {
  const [text, setText] = useState(value);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const submit = (next: string) => {
    clearTimeout(timer.current);
    if (next.trim() !== value) onSearch(next.trim());
  };
  return (
    <form
      role="search"
      className="relative"
      onSubmit={(e) => {
        e.preventDefault();
        submit(text);
      }}
    >
      <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-ink-soft" aria-hidden />
      <label htmlFor="library-search" className="sr-only">
        Search the library
      </label>
      <input
        id="library-search"
        type="search"
        value={text}
        maxLength={200}
        placeholder="Search titles and contents"
        onChange={(e) => {
          const next = e.target.value;
          setText(next);
          clearTimeout(timer.current);
          timer.current = setTimeout(() => submit(next), SEARCH_DELAY_MS);
        }}
        className={`${inputClass} pl-11`}
      />
    </form>
  );
}

function Results({
  items: loaded,
  total,
  offset,
  selectedId,
  passageId,
  onSelect,
  onPage,
  passageHref,
}: {
  items: LibraryItem[];
  total: number;
  offset: number;
  selectedId: string | null;
  passageId: string | null;
  onSelect: (id: string) => void;
  onPage: (offset: number) => void;
  passageHref: (id: string, passage: string) => string;
}) {
  const { topicName, classNameOf } = useLibraryNames();
  // Live document state reported by the detail panel (status while reading, edits just saved).
  const [live, setLive] = useState<Record<string, LibraryDocument>>({});
  const items = loaded.map((item) => {
    const latest = item.document_id ? live[item.document_id] : undefined;
    if (!latest || latest.updated_at < item.updated_at) return item;
    const { title, category, category_source, topic_id, topic_source, class_id, status, error, key_terms } = latest;
    return { ...item, title, category, category_source, topic_id, topic_source, class_id, status, error, key_terms };
  });
  const selected = items.find((i) => itemId(i) === selectedId) ?? (selectedId ? null : items[0]);
  const last = offset + items.length;
  // On phones and tablets the details sit below the list, so bring them into view when chosen.
  const detail = useRef<HTMLDivElement>(null);
  const showDetail = () => {
    if (window.matchMedia("(max-width: 1023px)").matches) detail.current?.scrollIntoView({ block: "start" });
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1.2fr_1fr]">
      <div className="min-w-0 space-y-3">
        <p role="status" className="px-1 text-[13px] text-ink-muted">
          {total} {total === 1 ? "item" : "items"}
        </p>
        <Card className="p-2 sm:p-3">
          <ul className="space-y-1" aria-label="Library items">
            {items.map((item) => {
              const id = itemId(item);
              const active = selected !== null && itemId(selected) === id;
              return (
                <li key={id} className={`rounded-[20px] transition ${active ? "bg-brand-50 ring-1 ring-brand-200" : "hover:bg-brand-50/60"}`}>
                  <button
                    type="button"
                    onClick={() => {
                      onSelect(id);
                      showDetail();
                    }}
                    aria-current={active ? "true" : undefined}
                    data-item-id={id}
                    className="flex w-full items-start gap-3 rounded-[20px] p-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                  >
                    <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-brand-50 text-brand-600">
                      <LibraryIcon category={item.category} contentType={item.content_type} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-medium text-ink">{item.title}</span>
                      <span className="block truncate text-[13px] text-ink-muted">
                        {item.class_id ? classNameOf(item.class_id) : "Any class"} · {topicName(item.topic_id)}
                      </span>
                      <span className="mt-1.5 flex flex-wrap items-center gap-2">
                        <CategoryBadge category={item.category} source={item.category_source} />
                        {item.status !== "ready" && <LibraryStatusBadge status={item.status} />}
                        <span className="text-xs text-ink-soft">
                          {formatBytes(item.size_bytes)} · {formatDate(item.created_at)}
                        </span>
                      </span>
                    </span>
                  </button>
                  {item.matches.length > 0 && <Matches item={item} passageHref={passageHref} onOpen={showDetail} />}
                </li>
              );
            })}
          </ul>
        </Card>
        {(offset > 0 || last < total) && (
          <nav aria-label="Library pages" className="flex items-center justify-between px-1">
            <Button
              variant="secondary"
              size="sm"
              disabled={offset === 0}
              icon={<ChevronLeft className="size-4" aria-hidden />}
              onClick={() => onPage(Math.max(0, offset - PAGE_SIZE))}
            >
              Previous
            </Button>
            <span className="text-[13px] text-ink-muted tabular-nums">
              {offset + 1}–{last} of {total}
            </span>
            <Button variant="secondary" size="sm" disabled={last >= total} onClick={() => onPage(offset + PAGE_SIZE)}>
              Next <ChevronRight className="size-4" aria-hidden />
            </Button>
          </nav>
        )}
      </div>

      <div ref={detail} className="min-w-0 scroll-mt-20 lg:sticky lg:top-24 lg:self-start">
        <Card className="p-6 lg:max-h-[calc(100dvh-9rem)] lg:overflow-y-auto">
          {selected?.item_type === "recording" ? (
            <RecordingPanel key={itemId(selected)} item={selected} />
          ) : selected || selectedId?.startsWith("doc_") ? (
            <DocumentPanel
              key={selected ? itemId(selected) : selectedId}
              documentId={selected ? itemId(selected) : (selectedId as string)}
              passageId={passageId}
              onChange={(d) => setLive((prev) => ({ ...prev, [d.document_id]: d }))}
            />
          ) : (
            <p className="text-sm text-ink-muted">This item isn&apos;t in the current results. Select one from the list.</p>
          )}
        </Card>
      </div>
    </div>
  );
}

function Matches({
  item,
  passageHref,
  onOpen,
}: {
  item: LibraryItem;
  passageHref: (id: string, passage: string) => string;
  onOpen: () => void;
}) {
  const label = (m: LibraryMatch) =>
    m.kind === "transcript" ? formatTimestamp(m.start_ms ?? 0) : locatorLabel(m.locator_type!, m.number!);
  return (
    <ul className="space-y-1 px-3 pb-3 sm:pl-[68px]" aria-label={`Matches in ${item.title}`}>
      {item.matches.map((m) => (
        <li key={m.segment_id ?? m.passage_id}>
          <Link
            href={matchHref(item, m, passageHref)}
            scroll={false}
            onClick={m.kind === "passage" ? onOpen : undefined}
            className="flex items-start gap-2 rounded-xl border border-line bg-white px-2.5 py-1.5 text-[13px] text-ink-muted transition hover:border-brand-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
          >
            <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-brand-100 px-2 py-0.5 text-[11px] font-semibold text-brand-700">
              {m.kind === "transcript" ? <Clock className="size-3" aria-hidden /> : <FileText className="size-3" aria-hidden />}
              {label(m)}
            </span>
            <span dir="auto" className="min-w-0 break-words">
              {m.snippet}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function DocumentPanel({
  documentId,
  passageId,
  onChange,
}: {
  documentId: string;
  passageId: string | null;
  onChange: (document: LibraryDocument) => void;
}) {
  const { teacherId } = useLibraryNames();
  const query = useApiQuery(`document:${documentId}`, () => getDocument(documentId, teacherId));
  return (
    <QueryView query={query} subject="This document" compact>
      {(document) => <DocumentDetail document={document} focusPassageId={passageId} onChange={onChange} />}
    </QueryView>
  );
}

function RecordingPanel({ item }: { item: LibraryItem }) {
  const { teacherId, topicName, classNameOf } = useLibraryNames();
  const src = fileHref(API_BASE_URL, itemId(item), teacherId);
  const meta: Array<[string, string]> = [
    ["Topic", topicName(item.topic_id)],
    ["Class", item.class_id ? classNameOf(item.class_id) : "Any class"],
    ["File", item.original_filename],
    ["Uploaded", formatDateTime(item.created_at)],
  ];
  return (
    <div className="space-y-6">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <LibraryStatusBadge status={item.status} />
          <CategoryBadge category={item.category} source={item.category_source} />
        </div>
        <h2 className="mt-2 font-display text-xl leading-snug font-bold break-words text-ink">{item.title}</h2>
      </div>
      {item.content_type.startsWith("video/") ? (
        <video src={src} controls preload="metadata" className="max-h-64 w-full rounded-2xl bg-ink/5" />
      ) : (
        <audio src={src} controls preload="metadata" className="w-full" />
      )}
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-2xl bg-brand-50/70 p-4 text-sm">
        {meta.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-xs text-ink-muted">{label}</dt>
            <dd className="truncate font-medium text-ink" title={value}>
              {value}
            </dd>
          </div>
        ))}
      </dl>
      {item.error && <p className="rounded-2xl bg-rose-50 p-3 text-[13px] text-rose-700">{item.error.message}</p>}
      <ButtonLink
        href={item.status === "ready" ? `/teacher/analysis?recording=${item.recording_id}` : `/teacher/recordings?recording=${item.recording_id}`}
        variant="secondary"
        size="sm"
        icon={<ScanText className="size-4" aria-hidden />}
      >
        {item.status === "ready" ? "Open transcript & summary" : "Open in My recordings"}
      </ButtonLink>
    </div>
  );
}
