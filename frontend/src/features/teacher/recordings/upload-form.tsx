"use client";

import { CircleCheck, CloudUpload, FileAudio, FileVideo, Info, ListMusic, RotateCcw, X } from "lucide-react";
import { type DragEvent, type FormEvent, useEffect, useId, useRef, useState } from "react";

import type { Recording } from "@/lib/api/types";
import { ApiNotice } from "../components/api-notice";
import { RecordingStatusBadge } from "../components/badge";
import { Button, ButtonLink } from "../components/button";
import { Card } from "../components/card";
import { describedBy, Field, inputClass, selectClass } from "../components/field";
import { formatBytes, formatDateTime } from "../lib/format";
import { type UploadProgress, uploadRecording } from "../lib/teacher-api";
import { useTeacherWorkspace } from "../lib/teacher-context";
import { useApiMutation } from "../lib/use-api-mutation";
import {
  ACCEPT_ATTRIBUTE,
  fileProblem,
  MAX_UPLOAD_MB,
  serverFieldToFormField,
  SUPPORTED_LABEL,
  titleFromFilename,
  type UploadErrors,
  validateUpload,
} from "./upload-validation";

type Selected = { file: File; previewUrl: string };

export function UploadForm() {
  const { teacherId, classId: defaultClassId, topicId: defaultTopicId, identities, topics } = useTeacherWorkspace();
  const fileInput = useRef<HTMLInputElement>(null);
  const controller = useRef<AbortController | null>(null);
  const formId = useId();
  const [selected, setSelected] = useState<Selected | null>(null);
  const [title, setTitle] = useState("");
  const [classId, setClassId] = useState<string>(defaultClassId);
  const [topicId, setTopicId] = useState<string>(defaultTopicId);
  const [dragging, setDragging] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const [progress, setProgress] = useState<UploadProgress | null>(null);
  const [cancelled, setCancelled] = useState(false);
  const upload = useApiMutation(uploadRecording);

  // Release the in-browser preview URL when the file changes or the form unmounts.
  useEffect(() => {
    if (!selected) return;
    return () => URL.revokeObjectURL(selected.previewUrl);
  }, [selected]);

  // Abort an in-flight upload if the teacher navigates away.
  useEffect(() => () => controller.current?.abort(), []);

  const classes =
    identities.status === "success"
      ? identities.data.classes.filter((c) => c.teacher_id === teacherId)
      : [];

  const clientErrors: UploadErrors = submitted
    ? validateUpload({ file: selected?.file ?? null, title, classId, topicId })
    : {};
  const serverErrors: UploadErrors = {};
  const problem = upload.state.status === "error" ? upload.state.problem : null;
  if (problem?.kind === "validation") {
    for (const f of problem.fieldErrors ?? []) {
      const key = serverFieldToFormField(f.field);
      if (key) serverErrors[key] = f.message;
    }
  }
  if (problem?.status === 413) serverErrors.file = problem.message;
  const errors: UploadErrors = { ...serverErrors, ...clientErrors };
  const shownFileError = fileError ?? errors.file;
  // Server problems not attached to a field (network, 5xx, unmapped validation) get a notice.
  const showNotice = problem !== null && Object.keys(serverErrors).length === 0;

  function chooseFile(file: File | undefined) {
    if (!file) return;
    const issue = fileProblem(file);
    if (issue) {
      setFileError(issue);
      return;
    }
    setFileError(null);
    setCancelled(false);
    setSelected({ file, previewUrl: URL.createObjectURL(file) });
    if (!title.trim()) setTitle(titleFromFilename(file.name));
    upload.reset();
  }

  function removeFile() {
    setSelected(null);
    setFileError(null);
    setCancelled(false);
    if (fileInput.current) fileInput.current.value = "";
    upload.reset();
  }

  function startOver() {
    removeFile();
    setTitle("");
    setSubmitted(false);
    setProgress(null);
  }

  function onDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    chooseFile(event.dataTransfer.files?.[0]);
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitted(true);
    const problems = validateUpload({ file: selected?.file ?? null, title, classId, topicId });
    if (Object.keys(problems).length > 0 || !selected) return;

    const abort = new AbortController();
    controller.current = abort;
    setCancelled(false);
    setProgress({ loaded: 0, total: selected.file.size });
    await upload.run({
      file: selected.file,
      teacherId,
      classId,
      title: title.trim(),
      topicId: topicId || null,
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
    return <UploadSuccess recording={upload.state.data} onUploadAnother={startOver} />;
  }

  const isVideo = selected?.file.type.startsWith("video/") || selected?.file.name.toLowerCase().endsWith(".mp4");
  const pending = upload.state.status === "pending";

  return (
    <form onSubmit={onSubmit} noValidate className="grid grid-cols-1 gap-6 lg:grid-cols-[1.2fr_1fr]">
      <Card className="p-6">
        <h2 className="font-display text-lg font-medium text-ink">Lesson recording</h2>
        <p className="mt-0.5 text-sm text-ink-muted">Short audio or video of a lesson you taught.</p>

        <div className="mt-5">
          {!selected ? (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={onDrop}
              className={`relative flex flex-col items-center rounded-[24px] border-2 border-dashed px-6 py-10 text-center transition ${
                dragging
                  ? "border-lilac-500 bg-lilac-100/70"
                  : shownFileError
                    ? "border-rose-300 bg-rose-50/40"
                    : "border-lilac-200 bg-gradient-to-b from-lilac-50 to-white"
              }`}
            >
              <span className="grid size-16 place-items-center rounded-3xl bg-white text-lilac-600 shadow-[0_14px_30px_-14px_rgb(114_87_168/0.7)] ring-1 ring-lilac-100 motion-safe:animate-float">
                <CloudUpload className="size-7" aria-hidden />
              </span>
              <p className="mt-5 font-medium text-ink">Drag and drop your recording here</p>
              <p className="mt-1 text-sm text-ink-muted">
                {SUPPORTED_LABEL} · up to {MAX_UPLOAD_MB} MB
              </p>
              <Button
                variant="secondary"
                className="mt-5"
                onClick={() => fileInput.current?.click()}
                aria-describedby={shownFileError ? `${formId}-file-error` : undefined}
              >
                Browse files
              </Button>
              <input
                ref={fileInput}
                id={`${formId}-file`}
                type="file"
                accept={ACCEPT_ATTRIBUTE}
                className="sr-only"
                tabIndex={-1}
                aria-label="Lesson recording file"
                onChange={(e) => chooseFile(e.target.files?.[0])}
              />
            </div>
          ) : (
            <div className="rounded-[24px] border border-lilac-100 bg-lilac-50/60 p-4">
              <div className="flex items-start gap-3">
                <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-white text-lilac-600 shadow-soft">
                  {isVideo ? <FileVideo className="size-5" aria-hidden /> : <FileAudio className="size-5" aria-hidden />}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium text-ink" data-testid="selected-file-name">
                    {selected.file.name}
                  </p>
                  <p className="text-[13px] text-ink-muted">
                    {formatBytes(selected.file.size)} · {selected.file.type || "unknown type"}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={removeFile}
                  disabled={pending}
                  aria-label={`Remove ${selected.file.name}`}
                >
                  <X className="size-4" aria-hidden />
                </Button>
              </div>
              {isVideo ? (
                <video src={selected.previewUrl} controls className="mt-4 max-h-56 w-full rounded-2xl bg-ink/5" />
              ) : (
                <audio src={selected.previewUrl} controls className="mt-4 w-full" />
              )}
              {pending && progress && <UploadProgressBar progress={progress} />}
            </div>
          )}
          {shownFileError && (
            <p id={`${formId}-file-error`} role="alert" className="mt-2 text-[13px] font-medium text-rose-600">
              {shownFileError}
            </p>
          )}
        </div>

        <div className="mt-5 flex gap-3 rounded-2xl bg-lilac-50/70 p-4 text-[13px] text-ink-muted">
          <Info className="mt-0.5 size-4 shrink-0 text-lilac-600" aria-hidden />
          <p>
            Only upload recordings you have consent to process. Files are stored on this project&apos;s backend server,
            not in the browser. Transcription and summaries are a separate step you start from My recordings.
          </p>
        </div>
      </Card>

      <Card className="flex flex-col p-6">
        <h2 className="font-display text-lg font-medium text-ink">Details</h2>
        <fieldset disabled={pending} className="mt-5 min-w-0 space-y-5">
          <Field label="Lesson title" htmlFor={`${formId}-title`} required error={errors.title} hint="Shown in your recordings list.">
            <input
              id={`${formId}-title`}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              maxLength={300}
              placeholder="e.g. Week 6 · Elimination method"
              aria-invalid={Boolean(errors.title)}
              aria-describedby={describedBy(`${formId}-title`, errors.title, "hint")}
              className={inputClass}
            />
          </Field>

          <Field label="Class" htmlFor={`${formId}-class`} required error={errors.classId}>
            <select
              id={`${formId}-class`}
              value={classId}
              onChange={(e) => setClassId(e.target.value)}
              aria-invalid={Boolean(errors.classId)}
              aria-describedby={describedBy(`${formId}-class`, errors.classId)}
              className={selectClass}
            >
              <option value="">Select a class</option>
              {classes.map((c) => (
                <option key={c.class_id} value={c.class_id}>
                  {c.name}
                </option>
              ))}
              {identities.status !== "success" && classId && <option value={classId}>{classId}</option>}
            </select>
          </Field>

          <Field
            label="Curriculum topic"
            htmlFor={`${formId}-topic`}
            error={errors.topicId}
            hint="Links the lesson to student practice on the same topic."
          >
            <select
              id={`${formId}-topic`}
              value={topicId}
              onChange={(e) => setTopicId(e.target.value)}
              aria-invalid={Boolean(errors.topicId)}
              aria-describedby={describedBy(`${formId}-topic`, errors.topicId, "hint")}
              className={selectClass}
            >
              <option value="">Not linked to a topic</option>
              {topics.map((t) => (
                <option key={t.topic_id} value={t.topic_id}>
                  {t.name}
                </option>
              ))}
            </select>
          </Field>
        </fieldset>

        <div className="mt-6 flex-1 space-y-3" aria-live="polite">
          {showNotice && problem && <ApiNotice problem={problem} subject="Recording upload" compact />}
          {problem && (
            <p className="text-[13px] text-ink-muted">Your file and details are kept here — nothing was saved.</p>
          )}
          {cancelled && (
            <p role="status" className="rounded-2xl bg-lilac-50 p-3 text-[13px] text-ink-muted">
              Upload cancelled. Nothing was saved; your file is still selected.
            </p>
          )}
        </div>

        <div className="mt-6 flex flex-wrap justify-end gap-2 border-t border-lilac-100 pt-5">
          {pending ? (
            <Button variant="ghost" onClick={() => controller.current?.abort()}>
              Cancel upload
            </Button>
          ) : (
            <ButtonLink href="/teacher/recordings" variant="ghost">
              Cancel
            </ButtonLink>
          )}
          <Button type="submit" loading={pending} icon={<CloudUpload className="size-4" aria-hidden />}>
            {pending ? "Uploading…" : "Upload recording"}
          </Button>
        </div>
      </Card>
    </form>
  );
}

function UploadProgressBar({ progress }: { progress: UploadProgress }) {
  const total = progress.total || 1;
  const percent = Math.min(100, Math.round((progress.loaded / total) * 100));
  const sent = progress.loaded >= total;
  return (
    <div className="mt-4" data-testid="upload-progress">
      <div className="flex items-center justify-between text-[13px]">
        <span className="font-medium text-ink">{sent ? "Saving on the server…" : "Uploading…"}</span>
        <span className="text-ink-muted tabular-nums">
          {formatBytes(progress.loaded)} / {formatBytes(total)} · {percent}%
        </span>
      </div>
      <div
        role="progressbar"
        aria-label="Upload progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="mt-2 h-2.5 overflow-hidden rounded-full bg-white ring-1 ring-lilac-100"
      >
        <div
          className={`h-full rounded-full bg-gradient-to-r from-lilac-400 to-lilac-600 transition-[width] duration-300 ${
            sent ? "motion-safe:animate-pulse" : ""
          }`}
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}

function UploadSuccess({ recording, onUploadAnother }: { recording: Recording; onUploadAnother: () => void }) {
  const { topicName, identities } = useTeacherWorkspace();
  const className =
    identities.status === "success"
      ? (identities.data.classes.find((c) => c.class_id === recording.class_id)?.name ?? recording.class_id)
      : recording.class_id;
  const details: Array<[string, string]> = [
    ["File", recording.original_filename],
    ["Size", `${formatBytes(recording.size_bytes)} · ${recording.content_type}`],
    ["Class", className],
    ["Topic", topicName(recording.topic_id)],
    ["Saved", formatDateTime(recording.created_at)],
    ["Recording ID", recording.recording_id],
  ];
  return (
    <Card className="mx-auto max-w-xl p-8" data-testid="upload-success">
      <div className="text-center">
        <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-emerald-50 text-emerald-600">
          <CircleCheck className="size-7" aria-hidden />
        </span>
        <h2 className="mt-4 font-display text-2xl font-medium text-ink" role="status">
          Recording uploaded
        </h2>
        <p className="mt-2 text-sm text-ink-muted">
          The backend stored <span className="font-medium text-ink">“{recording.title}”</span>.
        </p>
        <div className="mt-3 flex justify-center">
          <RecordingStatusBadge status={recording.status} />
        </div>
      </div>
      <dl className="mt-6 grid grid-cols-1 gap-x-4 gap-y-3 rounded-2xl bg-lilac-50/70 p-4 text-sm sm:grid-cols-2">
        {details.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-xs text-ink-muted">{label}</dt>
            <dd className={`truncate font-medium text-ink ${label === "Recording ID" ? "font-mono text-[12px]" : ""}`} title={value}>
              {value}
            </dd>
          </div>
        ))}
      </dl>
      <div className="mt-6 flex flex-wrap justify-center gap-2">
        <Button variant="secondary" onClick={onUploadAnother} icon={<RotateCcw className="size-4" aria-hidden />}>
          Upload another
        </Button>
        <ButtonLink
          href={`/teacher/recordings?recording=${recording.recording_id}`}
          icon={<ListMusic className="size-4" aria-hidden />}
        >
          View in My recordings
        </ButtonLink>
      </div>
    </Card>
  );
}
