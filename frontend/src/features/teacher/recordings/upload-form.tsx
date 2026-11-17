"use client";

import { CircleCheck, CloudUpload, FileAudio, FileVideo, Info, ScanText, X } from "lucide-react";
import { type DragEvent, type FormEvent, useEffect, useId, useRef, useState } from "react";

import type { Recording } from "@/lib/api/types";
import { ApiNotice } from "../components/api-notice";
import { Button, ButtonLink } from "../components/button";
import { Card } from "../components/card";
import { describedBy, Field, inputClass, selectClass } from "../components/field";
import { formatBytes } from "../lib/format";
import { uploadRecording } from "../lib/teacher-api";
import { useTeacherWorkspace } from "../lib/teacher-context";
import { useApiMutation } from "../lib/use-api-mutation";
import {
  ACCEPT_ATTRIBUTE,
  fileProblem,
  MAX_UPLOAD_MB,
  serverFieldToFormField,
  type UploadErrors,
  validateUpload,
} from "./upload-validation";

type Selected = { file: File; previewUrl: string };

export function UploadForm() {
  const { teacherId, classId: defaultClassId, topicId: defaultTopicId, identities, topics } = useTeacherWorkspace();
  const fileInput = useRef<HTMLInputElement>(null);
  const formId = useId();
  const [selected, setSelected] = useState<Selected | null>(null);
  const [title, setTitle] = useState("");
  const [classId, setClassId] = useState<string>(defaultClassId);
  const [topicId, setTopicId] = useState<string>(defaultTopicId);
  const [dragging, setDragging] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const upload = useApiMutation(uploadRecording);

  // Release the in-browser preview URL when the file changes or the form unmounts.
  useEffect(() => {
    if (!selected) return;
    return () => URL.revokeObjectURL(selected.previewUrl);
  }, [selected]);

  const classes =
    identities.status === "success"
      ? identities.data.classes.filter((c) => c.teacher_id === teacherId)
      : [];

  const clientErrors: UploadErrors = submitted
    ? validateUpload({ file: selected?.file ?? null, title, classId, topicId })
    : {};
  const serverErrors: UploadErrors = {};
  if (upload.state.status === "error" && upload.state.problem.kind === "validation") {
    for (const f of upload.state.problem.fieldErrors ?? []) {
      const key = serverFieldToFormField(f.field);
      if (key) serverErrors[key] = f.message;
    }
  }
  const errors: UploadErrors = { ...serverErrors, ...clientErrors };
  const shownFileError = fileError ?? errors.file;

  function chooseFile(file: File | undefined) {
    if (!file) return;
    const problem = fileProblem(file);
    if (problem) {
      setFileError(problem);
      return;
    }
    setFileError(null);
    setSelected({ file, previewUrl: URL.createObjectURL(file) });
    if (!title.trim()) setTitle(file.name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " "));
    upload.reset();
  }

  function removeFile() {
    setSelected(null);
    setFileError(null);
    if (fileInput.current) fileInput.current.value = "";
    upload.reset();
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
    await upload.run({
      file: selected.file,
      teacherId,
      classId,
      title: title.trim(),
      topicId: topicId || null,
    });
  }

  if (upload.state.status === "success") {
    return <UploadSuccess recording={upload.state.data} />;
  }

  const isVideo = selected?.file.type.startsWith("video/");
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
                MP3, WAV, M4A, MP4, WebM or MOV · up to {MAX_UPLOAD_MB} MB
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
                  <p className="truncate font-medium text-ink">{selected.file.name}</p>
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
            Only upload recordings you have consent to process. After upload, the lesson is transcribed and summarised,
            and you can ask the Virtual TA about it.
          </p>
        </div>
      </Card>

      <Card className="flex flex-col p-6">
        <h2 className="font-display text-lg font-medium text-ink">Details</h2>
        <div className="mt-5 space-y-5">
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
        </div>

        <div className="mt-6 flex-1 space-y-4">
          {upload.state.status === "error" && upload.state.problem.kind !== "validation" && (
            <ApiNotice problem={upload.state.problem} subject="Recording upload" compact />
          )}
          {upload.state.status === "error" && upload.state.problem.kind === "not_implemented" && (
            <p className="text-[13px] text-ink-muted">Your file and details are kept — nothing was uploaded.</p>
          )}
        </div>

        <div className="mt-6 flex flex-wrap justify-end gap-2 border-t border-lilac-100 pt-5">
          <ButtonLink href="/teacher/recordings" variant="ghost">
            Cancel
          </ButtonLink>
          <Button type="submit" loading={pending} icon={<CloudUpload className="size-4" aria-hidden />}>
            {pending ? "Uploading…" : "Upload recording"}
          </Button>
        </div>
      </Card>
    </form>
  );
}

function UploadSuccess({ recording }: { recording: Recording }) {
  return (
    <Card className="mx-auto max-w-xl p-8 text-center">
      <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-emerald-50 text-emerald-600">
        <CircleCheck className="size-7" aria-hidden />
      </span>
      <h2 className="mt-4 font-display text-2xl font-medium text-ink">Recording uploaded</h2>
      <p className="mt-2 text-sm text-ink-muted">
        “{recording.title}” is stored with status <span className="font-medium">{recording.status}</span>. Start processing
        to generate the transcript and summary.
      </p>
      <div className="mt-6 flex flex-wrap justify-center gap-2">
        <ButtonLink href="/teacher/recordings" variant="secondary">
          Go to recordings
        </ButtonLink>
        <ButtonLink
          href={`/teacher/analysis?recording=${recording.recording_id}`}
          icon={<ScanText className="size-4" aria-hidden />}
        >
          Open analysis
        </ButtonLink>
      </div>
    </Card>
  );
}
