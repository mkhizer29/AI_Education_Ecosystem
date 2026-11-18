"use client";

import { Check, CircleX, FileAudio, FileVideo, LoaderCircle, RefreshCw, ScanText } from "lucide-react";

import type { Recording, RecordingStatus } from "@/lib/api/types";
import { ApiNotice } from "../components/api-notice";
import { RecordingStatusBadge, SampleBadge } from "../components/badge";
import { Button, ButtonLink } from "../components/button";
import { formatBytes, formatDateTime, formatTimestamp } from "../lib/format";
import { processRecording } from "../lib/teacher-api";
import { useTeacherWorkspace } from "../lib/teacher-context";
import { useApiMutation } from "../lib/use-api-mutation";
import { failedStage, processAction, processingMessage, shouldPoll } from "./processing-state";
import { usePolledRecording } from "./use-polled-recording";

const STAGES: Array<{ status: Exclude<RecordingStatus, "failed">; label: string; text: string }> = [
  { status: "uploaded", label: "Uploaded", text: "File stored on the server" },
  { status: "transcribing", label: "Transcribing", text: "Speech converted to timestamped text" },
  { status: "summarizing", label: "Summarising", text: "Summary and topics extracted from the transcript" },
  { status: "ready", label: "Ready", text: "Transcript and summary available" },
];

/** Vertical processing timeline following the contract's status flow. */
export function StatusTimeline({ recording }: { recording: Recording }) {
  const stage = failedStage(recording);
  // Index of the step that failed (transcribing = 1, summarising = 2), or of the current step.
  const failedIndex = stage === "summarization" ? 2 : stage === "transcription" ? 1 : -1;
  const current = failedIndex >= 0 ? failedIndex : STAGES.findIndex((s) => s.status === recording.status);
  // "uploaded" and "ready" are finished steps; nothing is in progress.
  const settled = recording.status === "ready" || recording.status === "uploaded";

  return (
    <ol className="relative space-y-5" aria-label="Processing status">
      {STAGES.map((step, i) => {
        const isFailed = i === failedIndex;
        const done = !isFailed && (i < current || recording.status === "ready" || (i === current && settled));
        const active = failedIndex < 0 && i === current && !settled;
        return (
          <li key={step.status} className="relative flex gap-3">
            {i < STAGES.length - 1 && (
              <span
                aria-hidden
                className={`absolute top-8 left-[15px] h-[calc(100%-12px)] w-px ${done ? "bg-lilac-400" : "bg-lilac-100"}`}
              />
            )}
            <span
              className={`relative z-10 grid size-8 shrink-0 place-items-center rounded-full ring-4 ring-white ${
                isFailed
                  ? "bg-rose-100 text-rose-600"
                  : done
                    ? "bg-lilac-600 text-white"
                    : active
                      ? "bg-lilac-100 text-lilac-700"
                      : "bg-[#f1eff6] text-ink-soft"
              }`}
            >
              {isFailed ? (
                <CircleX className="size-4" aria-hidden />
              ) : done ? (
                <Check className="size-4" aria-hidden />
              ) : active ? (
                <span className="size-2.5 rounded-full bg-lilac-600 motion-safe:animate-pulse" />
              ) : (
                <span className="text-xs font-semibold">{i + 1}</span>
              )}
            </span>
            <div className="min-w-0 pt-1">
              <p className={`text-sm font-medium ${isFailed ? "text-rose-700" : "text-ink"}`}>
                {isFailed ? `${step.label} failed` : step.label}
                {active && <span className="sr-only"> (in progress)</span>}
              </p>
              <p className="text-[13px] break-words text-ink-muted">
                {isFailed ? (recording.error?.message ?? "Processing stopped. The file is kept.") : step.text}
              </p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/**
 * "Process recording" / "Retry processing". Calls the real backend; shows its 202 status or its
 * error (503 not configured, 409 already processing, …). Never sets a status locally.
 */
export function ProcessControl({
  recording,
  onStarted,
  disabled = false,
}: {
  recording: Recording;
  onStarted: (recording: Recording) => void;
  disabled?: boolean;
}) {
  const process = useApiMutation(processRecording);
  const action = processAction(recording);

  if (!action) {
    return shouldPoll(recording.status) ? (
      <p role="status" className="flex items-center gap-2 text-[13px] text-ink-muted">
        <LoaderCircle className="size-4 text-lilac-600 motion-safe:animate-spin" aria-hidden />
        {processingMessage(recording)}
      </p>
    ) : null;
  }

  return (
    <div className="space-y-3">
      <Button
        variant={action.retry ? "secondary" : "primary"}
        loading={process.state.status === "pending"}
        disabled={disabled}
        icon={<RefreshCw className="size-4" aria-hidden />}
        onClick={async () => {
          const result = await process.run(recording.recording_id);
          if (result.status === "success") onStarted(result.data);
        }}
      >
        {process.state.status === "pending" ? "Starting…" : action.label}
      </Button>
      {process.state.status === "error" && (
        <ApiNotice problem={process.state.problem} subject="Recording processing" compact />
      )}
    </div>
  );
}

export function RecordingDetail({
  recording: initial,
  isSample,
  onChange,
}: {
  recording: Recording;
  isSample: boolean;
  onChange?: (recording: Recording) => void;
}) {
  const { topicName, identities } = useTeacherWorkspace();
  const { recording, update, pollProblem } = usePolledRecording(initial, onChange);
  const className =
    identities.status === "success"
      ? (identities.data.classes.find((c) => c.class_id === recording.class_id)?.name ?? recording.class_id)
      : recording.class_id;
  const isVideo = recording.content_type.startsWith("video/");

  const meta: Array<[string, string]> = [
    ["Topic", topicName(recording.topic_id)],
    ["Class", className],
    ["File", recording.original_filename],
    ["Size", formatBytes(recording.size_bytes)],
    ["Duration", recording.duration_ms == null ? "Not measured yet" : formatTimestamp(recording.duration_ms)],
    ["Uploaded", formatDateTime(recording.created_at)],
  ];

  return (
    <div className="space-y-6">
      <div className="flex items-start gap-3">
        <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-lilac-100 to-white text-lilac-600 ring-1 ring-lilac-100">
          {isVideo ? <FileVideo className="size-5" aria-hidden /> : <FileAudio className="size-5" aria-hidden />}
        </span>
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2" aria-live="polite">
            <RecordingStatusBadge status={recording.status} />
            {isSample && <SampleBadge />}
          </div>
          <h2 className="mt-2 font-display text-xl leading-snug font-medium text-ink">{recording.title}</h2>
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-3 rounded-2xl bg-lilac-50/70 p-4 text-sm">
        {meta.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-xs text-ink-muted">{label}</dt>
            <dd className="truncate font-medium text-ink" title={value}>
              {value}
            </dd>
          </div>
        ))}
      </dl>

      <div>
        <h3 className="mb-4 text-xs font-semibold tracking-[0.12em] text-ink-soft uppercase">Processing</h3>
        <StatusTimeline recording={recording} />
      </div>

      {pollProblem && (
        <p role="status" className="rounded-2xl bg-amber-50 p-3 text-[13px] text-amber-800">
          Couldn&apos;t refresh the status ({pollProblem.title.toLowerCase()}). Retrying automatically…
        </p>
      )}

      <div className="flex flex-wrap items-start gap-2">
        <ButtonLink
          href={`/teacher/analysis?recording=${recording.recording_id}`}
          variant={recording.status === "ready" ? "primary" : "secondary"}
          icon={<ScanText className="size-4" aria-hidden />}
        >
          {recording.status === "ready" ? "Open transcript & summary" : "Open analysis"}
        </ButtonLink>
        <ProcessControl recording={recording} onStarted={update} disabled={isSample} />
      </div>
      {isSample && (
        <p className="text-xs text-ink-muted">
          This is a sample recording. Actions still call the real backend and report its actual response.
        </p>
      )}
    </div>
  );
}
