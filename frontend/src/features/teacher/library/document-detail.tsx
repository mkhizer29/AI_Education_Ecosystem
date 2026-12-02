"use client";

import { Download, ExternalLink, LoaderCircle, Pencil, RefreshCw, Sparkles } from "lucide-react";
import { type FormEvent, useEffect, useId, useState } from "react";

import type { DocumentCategory, LibraryDocument, UpdateDocumentRequest } from "@/lib/api/types";
import { API_BASE_URL } from "@/lib/config";
import { ApiNotice } from "../components/api-notice";
import { Badge } from "../components/badge";
import { askItemHref } from "../assistant/library-answer-state";
import { Button, ButtonLink, buttonClass } from "../components/button";
import { Field, inputClass, selectClass } from "../components/field";
import { QueryView } from "../components/query-view";
import { formatBytes, formatDateTime } from "../lib/format";
import { getPassages, retryDocument, updateDocument } from "../lib/teacher-api";
import { useTeacherWorkspace } from "../lib/teacher-context";
import { useApiMutation } from "../lib/use-api-mutation";
import { useApiQuery } from "../lib/use-api-query";
import { documentField } from "./document-validation";
import { AutoMark, CategoryBadge, LibraryIcon, LibraryStatusBadge } from "./library-badges";
import { CATEGORY_NAME, DOCUMENT_CATEGORIES, fileHref, groupPassages, locatorLabel, unitCountLabel } from "./library-state";
import { usePolledDocument } from "./use-polled-document";

export function DocumentDetail({
  document: initial,
  focusPassageId,
  onChange,
}: {
  document: LibraryDocument;
  focusPassageId: string | null;
  onChange?: (document: LibraryDocument) => void;
}) {
  const { teacherId, topicName, classNameOf } = useLibraryNames();
  const { document, polling, problem, update } = usePolledDocument(initial, onChange);
  const [editing, setEditing] = useState(false);
  const isPdf = document.format === "pdf";

  const meta: Array<[string, React.ReactNode]> = [
    [
      "Topic",
      <span key="topic" className="inline-flex max-w-full items-center gap-1.5">
        <span className="truncate">{topicName(document.topic_id)}</span>
        <AutoMark source={document.topic_id ? document.topic_source : null} />
      </span>,
    ],
    ["Class", document.class_id ? classNameOf(document.class_id) : "Any class"],
    ["Length", unitCountLabel(document.locator_type, document.unit_count)],
    ["Size", formatBytes(document.size_bytes)],
    ["File", document.original_filename],
    ["Uploaded", formatDateTime(document.created_at)],
  ];

  return (
    <div className="space-y-6" data-testid="document-detail">
      <div className="flex items-start gap-3">
        <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-brand-50 text-brand-600 ring-1 ring-brand-100">
          <LibraryIcon category={document.category} contentType={document.content_type} />
        </span>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2" aria-live="polite">
            <LibraryStatusBadge status={document.status} />
            <CategoryBadge category={document.category} source={document.category_source} />
          </div>
          <h2 className="mt-2 font-display text-xl leading-snug font-bold break-words text-ink">{document.title}</h2>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <a
          href={fileHref(API_BASE_URL, document.document_id, teacherId)}
          target="_blank"
          rel="noopener noreferrer"
          className={buttonClass("primary", "sm")}
        >
          {isPdf ? <ExternalLink className="size-4" aria-hidden /> : <Download className="size-4" aria-hidden />}
          {isPdf ? "Open PDF" : "Download"}
        </a>
        {document.status === "ready" && (
          <ButtonLink href={askItemHref(document.document_id)} variant="soft" size="sm" icon={<Sparkles className="size-4" aria-hidden />}>
            Ask about this
          </ButtonLink>
        )}
        {!editing && (
          <Button variant="secondary" size="sm" icon={<Pencil className="size-4" aria-hidden />} onClick={() => setEditing(true)}>
            Edit details
          </Button>
        )}
      </div>

      {editing ? (
        <EditForm
          key={document.document_id}
          document={document}
          onDone={(saved) => {
            if (saved) update(saved);
            setEditing(false);
          }}
        />
      ) : (
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-2xl bg-brand-50/70 p-4 text-sm">
          {meta.map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-xs text-ink-muted">{label}</dt>
              <dd className="truncate font-medium text-ink" title={typeof value === "string" ? value : undefined}>
                {value}
              </dd>
            </div>
          ))}
        </dl>
      )}

      {document.key_terms.length > 0 && (
        <div>
          <h3 className="mb-2 text-xs font-semibold tracking-[0.12em] text-ink-soft uppercase">Main terms (automatic)</h3>
          <ul className="flex flex-wrap gap-1.5">
            {document.key_terms.map((term) => (
              <li key={term}>
                <Badge tone="neutral">{term}</Badge>
              </li>
            ))}
          </ul>
        </div>
      )}

      {polling && (
        <p role="status" className="flex items-center gap-2 text-[13px] text-ink-muted">
          <LoaderCircle className="size-4 text-brand-600 motion-safe:animate-spin" aria-hidden />
          Reading the document… This updates automatically.
        </p>
      )}
      {problem && (
        <p role="status" className="rounded-2xl bg-amber-50 p-3 text-[13px] text-amber-800">
          Couldn&apos;t refresh the status. Retrying automatically…
        </p>
      )}
      {document.status === "failed" && <FailedNotice document={document} onStarted={update} />}
      {document.status === "ready" && <DocumentText document={document} focusPassageId={focusPassageId} />}
    </div>
  );
}

/** Names for IDs shown in the library. */
export function useLibraryNames() {
  const { teacherId, topicName, topics, identities } = useTeacherWorkspace();
  const classes =
    identities.status === "success" ? identities.data.classes.filter((c) => c.teacher_id === teacherId) : [];
  return {
    teacherId,
    topicName,
    topics,
    classes,
    classNameOf: (id: string) => classes.find((c) => c.class_id === id)?.name ?? id,
  };
}

function FailedNotice({ document, onStarted }: { document: LibraryDocument; onStarted: (d: LibraryDocument) => void }) {
  const retry = useApiMutation(retryDocument);
  return (
    <div className="space-y-3">
      <div role="alert" className="rounded-2xl border border-rose-200 bg-rose-50/70 p-4 text-sm">
        <p className="font-semibold text-ink">This document couldn&apos;t be read</p>
        <p className="mt-0.5 text-ink-muted">{document.error?.message}</p>
        <p className="mt-2 text-ink-muted">The file is saved and you can still open it. Its text won&apos;t appear in search.</p>
      </div>
      <Button
        variant="secondary"
        size="sm"
        loading={retry.state.status === "pending"}
        icon={<RefreshCw className="size-4" aria-hidden />}
        onClick={async () => {
          const result = await retry.run(document.document_id, document.teacher_id);
          if (result.status === "success") onStarted(result.data);
        }}
      >
        Try again
      </Button>
      {retry.state.status === "error" && <ApiNotice problem={retry.state.problem} subject="Reading this document" compact />}
    </div>
  );
}

function DocumentText({ document, focusPassageId }: { document: LibraryDocument; focusPassageId: string | null }) {
  const { teacherId } = useTeacherWorkspace();
  const passages = useApiQuery(`passages:${document.document_id}:${document.updated_at}`, () =>
    getPassages(document.document_id, teacherId),
  );
  const loaded = passages.status === "success";
  useEffect(() => {
    if (loaded && focusPassageId) {
      window.document.getElementById(focusPassageId)?.scrollIntoView({ block: "nearest" });
    }
  }, [loaded, focusPassageId]);

  return (
    <div>
      <h3 className="mb-3 text-xs font-semibold tracking-[0.12em] text-ink-soft uppercase">Text</h3>
      <QueryView query={passages} subject="Document text" compact>
        {(data) => (
          <ol
            className="max-h-[26rem] space-y-4 overflow-y-auto rounded-2xl border border-line bg-paper p-4"
            tabIndex={0}
            aria-label="Document text"
          >
            {groupPassages(data.passages).map((group) => (
              <li key={group.passages[0].passage_id}>
                <p className="mb-1 flex items-center gap-2 text-xs font-semibold text-brand-700">
                  {locatorLabel(document.locator_type, group.number)}
                  {document.format === "pdf" && (
                    <a
                      href={fileHref(API_BASE_URL, document.document_id, teacherId, { page: group.number })}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-medium underline underline-offset-2"
                    >
                      Open<span className="sr-only"> page {group.number} of the PDF</span>
                    </a>
                  )}
                </p>
                {group.passages.map((p) => (
                  <p
                    key={p.passage_id}
                    id={p.passage_id}
                    dir="auto"
                    data-focused={p.passage_id === focusPassageId || undefined}
                    className="rounded-lg text-sm leading-relaxed whitespace-pre-wrap text-ink data-[focused]:bg-sun-200/60 data-[focused]:p-2"
                  >
                    {p.text}
                  </p>
                ))}
              </li>
            ))}
          </ol>
        )}
      </QueryView>
    </div>
  );
}

function EditForm({ document, onDone }: { document: LibraryDocument; onDone: (saved: LibraryDocument | null) => void }) {
  const { topics, classes, topicName } = useLibraryNames();
  const id = useId();
  const [title, setTitle] = useState(document.title);
  const [category, setCategory] = useState<DocumentCategory>(document.category);
  const [classId, setClassId] = useState(document.class_id ?? "");
  const [topicId, setTopicId] = useState(document.topic_id ?? "");
  const save = useApiMutation(updateDocument);
  const pending = save.state.status === "pending";
  const problem = save.state.status === "error" ? save.state.problem : null;
  const errors = Object.fromEntries(
    (problem?.fieldErrors ?? []).map((f) => [documentField(f.field) ?? f.field, f.message]),
  );
  const titleError = !title.trim() ? "Give the document a title." : errors.title;

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (!title.trim()) return;
    // Send only what changed, so an untouched automatic label stays marked as automatic.
    const changes: Omit<UpdateDocumentRequest, "teacher_id"> = {};
    if (title.trim() !== document.title) changes.title = title.trim();
    if (category !== document.category) changes.category = category;
    if (classId !== (document.class_id ?? "")) changes.class_id = classId || null;
    if (topicId !== (document.topic_id ?? "")) changes.topic_id = topicId || null;
    if (Object.keys(changes).length === 0) return onDone(null);
    const result = await save.run(document.document_id, { teacher_id: document.teacher_id, ...changes });
    if (result.status === "success") onDone(result.data);
  }

  return (
    <form onSubmit={onSubmit} noValidate className="space-y-4 rounded-2xl bg-brand-50/70 p-4">
      <fieldset disabled={pending} className="min-w-0 space-y-4">
        <Field label="Title" htmlFor={`${id}-title`} required error={titleError}>
          <input
            id={`${id}-title`}
            value={title}
            maxLength={300}
            onChange={(e) => setTitle(e.target.value)}
            aria-invalid={Boolean(titleError)}
            className={inputClass}
          />
        </Field>
        <Field label="Category" htmlFor={`${id}-category`} error={errors.category}>
          <select
            id={`${id}-category`}
            value={category}
            onChange={(e) => setCategory(e.target.value as DocumentCategory)}
            className={selectClass}
          >
            {DOCUMENT_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {CATEGORY_NAME[c]}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Class" htmlFor={`${id}-class`} error={errors.classId}>
          <select id={`${id}-class`} value={classId} onChange={(e) => setClassId(e.target.value)} className={selectClass}>
            <option value="">Any class</option>
            {classes.map((c) => (
              <option key={c.class_id} value={c.class_id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Curriculum topic" htmlFor={`${id}-topic`} error={errors.topicId}>
          <select id={`${id}-topic`} value={topicId} onChange={(e) => setTopicId(e.target.value)} className={selectClass}>
            <option value="">{topicName(null)}</option>
            {topics.map((t) => (
              <option key={t.topic_id} value={t.topic_id}>
                {t.name}
              </option>
            ))}
          </select>
        </Field>
      </fieldset>
      {problem && Object.keys(errors).length === 0 && <ApiNotice problem={problem} subject="Saving" compact />}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" size="sm" disabled={pending} onClick={() => onDone(null)}>
          Cancel
        </Button>
        <Button type="submit" size="sm" loading={pending}>
          Save changes
        </Button>
      </div>
    </form>
  );
}
