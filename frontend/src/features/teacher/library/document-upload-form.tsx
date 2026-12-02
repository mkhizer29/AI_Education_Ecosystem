"use client";

import { CircleCheck, CloudUpload, FileText, Info, LibraryBig, RotateCcw, X } from "lucide-react";
import Link from "next/link";
import { type DragEvent, type FormEvent, useEffect, useId, useRef, useState } from "react";

import type { DocumentCategory, LibraryDocument } from "@/lib/api/types";
import { ApiNotice } from "../components/api-notice";
import { Button, ButtonLink } from "../components/button";
import { Card } from "../components/card";
import { describedBy, Field, inputClass, selectClass } from "../components/field";
import { UploadProgressBar } from "../components/upload-progress";
import { formatBytes } from "../lib/format";
import { type UploadProgress, uploadDocument } from "../lib/teacher-api";
import { useApiMutation } from "../lib/use-api-mutation";
import { titleFromFilename } from "../recordings/upload-validation";
import { useLibraryNames } from "./document-detail";
import {
  DOCUMENT_ACCEPT,
  DOCUMENT_LABEL,
  documentField,
  documentProblem,
  type DocumentErrors,
  MAX_DOCUMENT_MB,
  validateDocument,
} from "./document-validation";
import { AutoMark, CategoryBadge, LibraryStatusBadge } from "./library-badges";
import { CATEGORY_NAME, DOCUMENT_CATEGORIES, unitCountLabel } from "./library-state";
import { usePolledDocument } from "./use-polled-document";

export function DocumentUploadForm() {
  const { teacherId, topics, classes } = useLibraryNames();
  const fileInput = useRef<HTMLInputElement>(null);
  const controller = useRef<AbortController | null>(null);
  const id = useId();
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState("");
  const [category, setCategory] = useState<DocumentCategory | "">("");
  const [classId, setClassId] = useState("");
  const [topicId, setTopicId] = useState("");
  const [dragging, setDragging] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const [cancelled, setCancelled] = useState(false);
  const upload = useApiMutation(uploadDocument);

  // Abort an in-flight upload if the teacher navigates away.
  useEffect(() => () => controller.current?.abort(), []);

  const problem = upload.state.status === "error" ? upload.state.problem : null;
  const serverErrors: DocumentErrors = {};
  for (const f of problem?.fieldErrors ?? []) {
    const key = documentField(f.field);
    if (key) serverErrors[key] = f.message;
  }
  if (problem?.status === 413) serverErrors.file = problem.message;
  const errors: DocumentErrors = { ...serverErrors, ...(submitted ? validateDocument({ file, title }) : {}) };
  const shownFileError = fileError ?? errors.file;
  const pending = upload.state.status === "pending";

  function chooseFile(next: File | undefined) {
    if (!next) return;
    const issue = documentProblem(next);
    setFileError(issue);
    if (issue) return;
    setCancelled(false);
    setFile(next);
    if (!title.trim()) setTitle(titleFromFilename(next.name));
    upload.reset();
  }

  function removeFile() {
    setFile(null);
    setFileError(null);
    setCancelled(false);
    if (fileInput.current) fileInput.current.value = "";
    upload.reset();
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    setSubmitted(true);
    if (!file || Object.keys(validateDocument({ file, title })).length > 0) return;
    const abort = new AbortController();
    controller.current = abort;
    setCancelled(false);
    setProgress({ loaded: 0, total: file.size });
    await upload.run({
      file,
      teacherId,
      title: title.trim(),
      classId: classId || null,
      topicId: topicId || null,
      category: category || null,
      onProgress: setProgress,
      signal: abort.signal,
    });
    if (abort.signal.aborted) {
      upload.reset();
      setCancelled(true);
    }
    controller.current = null;
    setProgress(null);
  }

  if (upload.state.status === "success") {
    return (
      <UploadedDocument
        document={upload.state.data}
        onAnother={() => {
          removeFile();
          setTitle("");
          setSubmitted(false);
        }}
      />
    );
  }

  return (
    <form onSubmit={onSubmit} noValidate className="grid grid-cols-1 gap-6 lg:grid-cols-[1.2fr_1fr]">
      <Card className="p-6">
        <h2 className="font-display text-lg font-bold text-ink">Document</h2>
        <p className="mt-0.5 text-sm text-ink-muted">Notes, slides, worksheets or reference material.</p>
        <div className="mt-5">
          {!file ? (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e: DragEvent) => {
                e.preventDefault();
                setDragging(false);
                chooseFile(e.dataTransfer.files?.[0]);
              }}
              className={`flex flex-col items-center rounded-[24px] border-2 border-dashed px-6 py-10 text-center transition ${
                dragging
                  ? "border-brand-500 bg-brand-100/70"
                  : shownFileError
                    ? "border-rose-300 bg-rose-50/40"
                    : "border-brand-200 bg-paper"
              }`}
            >
              <span className="grid size-16 place-items-center rounded-3xl bg-white text-brand-600 shadow-soft ring-1 ring-brand-100">
                <CloudUpload className="size-7" aria-hidden />
              </span>
              <p className="mt-5 font-medium text-ink">Drag and drop your document here</p>
              <p className="mt-1 text-sm text-ink-muted">
                {DOCUMENT_LABEL} · up to {MAX_DOCUMENT_MB} MB
              </p>
              <Button
                variant="secondary"
                className="mt-5"
                onClick={() => fileInput.current?.click()}
                aria-describedby={shownFileError ? `${id}-file-error` : undefined}
              >
                Browse files
              </Button>
              <input
                ref={fileInput}
                type="file"
                accept={DOCUMENT_ACCEPT}
                className="sr-only"
                tabIndex={-1}
                aria-label="Document file"
                onChange={(e) => chooseFile(e.target.files?.[0])}
              />
            </div>
          ) : (
            <div className="rounded-[24px] border border-brand-100 bg-brand-50/60 p-4">
              <div className="flex items-start gap-3">
                <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-white text-brand-600 shadow-soft">
                  <FileText className="size-5" aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-ink">{file.name}</p>
                  <p className="text-[13px] text-ink-muted">{formatBytes(file.size)}</p>
                </div>
                <Button variant="ghost" size="icon" onClick={removeFile} disabled={pending} aria-label={`Remove ${file.name}`}>
                  <X className="size-4" aria-hidden />
                </Button>
              </div>
              {pending && progress && <UploadProgressBar progress={progress} />}
            </div>
          )}
          {shownFileError && (
            <p id={`${id}-file-error`} role="alert" className="mt-2 text-[13px] font-medium text-rose-600">
              {shownFileError}
            </p>
          )}
        </div>
        <div className="mt-5 flex gap-3 rounded-2xl bg-brand-50/70 p-4 text-[13px] text-ink-muted">
          <Info className="mt-0.5 size-4 shrink-0 text-brand-600" aria-hidden />
          <p>
            Only upload material you have the right to use. Files stay on this project&apos;s backend and no AI service
            reads them here. Scanned pages without selectable text can be stored but not searched. For audio or video, use{" "}
            <Link href="/teacher/recordings/new" className="font-medium text-brand-700 underline underline-offset-2">
              Upload lesson
            </Link>
            .
          </p>
        </div>
      </Card>

      <Card className="flex flex-col p-6">
        <h2 className="font-display text-lg font-bold text-ink">Details</h2>
        <fieldset disabled={pending} className="mt-5 min-w-0 space-y-5">
          <Field label="Title" htmlFor={`${id}-title`} required error={errors.title}>
            <input
              id={`${id}-title`}
              value={title}
              maxLength={300}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Elimination worksheet"
              aria-invalid={Boolean(errors.title)}
              aria-describedby={describedBy(`${id}-title`, errors.title)}
              className={inputClass}
            />
          </Field>
          <Field label="Category" htmlFor={`${id}-category`} error={errors.category}>
            <select
              id={`${id}-category`}
              value={category}
              onChange={(e) => setCategory(e.target.value as DocumentCategory | "")}
              className={selectClass}
            >
              <option value="">Detect automatically</option>
              {DOCUMENT_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {CATEGORY_NAME[c]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Curriculum topic" htmlFor={`${id}-topic`} error={errors.topicId} hint="You can change the detected topic later.">
            <select id={`${id}-topic`} value={topicId} onChange={(e) => setTopicId(e.target.value)} className={selectClass}>
              <option value="">Detect automatically</option>
              {topics.map((t) => (
                <option key={t.topic_id} value={t.topic_id}>
                  {t.name}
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
        </fieldset>
        <div className="mt-6 flex-1 space-y-3" aria-live="polite">
          {problem && Object.keys(serverErrors).length === 0 && (
            <ApiNotice problem={problem} subject="Document upload" compact />
          )}
          {cancelled && (
            <p role="status" className="rounded-2xl bg-brand-50 p-3 text-[13px] text-ink-muted">
              Upload cancelled. Your file is still selected.
            </p>
          )}
        </div>
        <div className="mt-6 flex flex-wrap justify-end gap-2 border-t border-brand-100 pt-5">
          {pending ? (
            <Button variant="ghost" onClick={() => controller.current?.abort()}>
              Cancel upload
            </Button>
          ) : (
            <ButtonLink href="/teacher/library" variant="ghost">
              Cancel
            </ButtonLink>
          )}
          <Button type="submit" loading={pending} icon={<CloudUpload className="size-4" aria-hidden />}>
            {pending ? "Uploading…" : "Add to library"}
          </Button>
        </div>
      </Card>
    </form>
  );
}

function UploadedDocument({ document: initial, onAnother }: { document: LibraryDocument; onAnother: () => void }) {
  const { topicName, classNameOf } = useLibraryNames();
  const { document, polling } = usePolledDocument(initial);
  const details: Array<[string, React.ReactNode]> = [
    ["Category", polling ? "Detecting…" : <CategoryBadge key="c" category={document.category} source={document.category_source} />],
    [
      "Topic",
      polling && !document.topic_id ? (
        "Detecting…"
      ) : (
        <span key="t" className="inline-flex max-w-full items-center gap-1.5">
          <span className="truncate">{topicName(document.topic_id)}</span>
          <AutoMark source={document.topic_id ? document.topic_source : null} />
        </span>
      ),
    ],
    ["Class", document.class_id ? classNameOf(document.class_id) : "Any class"],
    ["Length", unitCountLabel(document.locator_type, document.unit_count)],
  ];
  return (
    <Card className="mx-auto max-w-xl p-8" data-testid="document-uploaded">
      <div className="text-center">
        <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-emerald-50 text-emerald-600">
          <CircleCheck className="size-7" aria-hidden />
        </span>
        <h2 className="mt-4 font-display text-2xl font-bold text-ink" role="status">
          Document added
        </h2>
        <p className="mt-2 text-sm break-words text-ink-muted">“{document.title}” is saved in your library.</p>
        <div className="mt-3 flex justify-center" aria-live="polite">
          <LibraryStatusBadge status={document.status} />
        </div>
      </div>
      <dl className="mt-6 grid grid-cols-1 gap-x-4 gap-y-3 rounded-2xl bg-brand-50/70 p-4 text-sm sm:grid-cols-2">
        {details.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-xs text-ink-muted">{label}</dt>
            <dd className="truncate font-medium text-ink">{value}</dd>
          </div>
        ))}
      </dl>
      {document.status === "failed" && (
        <p role="alert" className="mt-4 rounded-2xl bg-rose-50 p-3 text-[13px] text-rose-700">
          {document.error?.message} The file is saved, but its text won&apos;t appear in search.
        </p>
      )}
      <div className="mt-6 flex flex-wrap justify-center gap-2">
        <Button variant="secondary" onClick={onAnother} icon={<RotateCcw className="size-4" aria-hidden />}>
          Add another
        </Button>
        <ButtonLink href={`/teacher/library?item=${document.document_id}`} icon={<LibraryBig className="size-4" aria-hidden />}>
          View in library
        </ButtonLink>
      </div>
    </Card>
  );
}
