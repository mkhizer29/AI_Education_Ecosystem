"use client";

import { Check, CircleX, FileAudio, FileVideo, RefreshCw, ScanText } from "lucide-react";

import type { Recording, RecordingStatus } from "@/lib/api/types";
import { ApiNotice } from "../components/api-notice";
import { RecordingStatusBadge, SampleBadge } from "../components/badge";
import { Button, ButtonLink } from "../components/button";
import { formatBytes, formatDateTime, formatTimestamp } from "../lib/format";
import { processRecording } from "../lib/teacher-api";
import { useTeacherWorkspace } from "../lib/teacher-context";
import { useApiMutation } from "../lib/use-api-mutation";

const STAGES: Array<{ status: Exclude<RecordingStatus, "failed">; label: string; text: string }> = [
  { status: "uploaded", label: "Uploaded", text: "File stored on the server" },
  { status: "transcribing", label: "Transcribing", text: "Speech converted to timestamped text" },
  { status: "summarizing", label: "Summarising", text: "Summary and topics extracted" },
  { status: "ready", label: "Ready", text: "Transcript, summary and feedback available" },
];

/** Vertical processing timeline following the contract's status flow. */
export function StatusTimeline({ recording }: { recording: Recording }) {
  const failed = recording.status === "failed";
  const current = failed ? 0 : STAGES.findIndex((s) => s.status === recording.status);

  return (
    <ol className="relative space-y-5" aria-label="Processing status">
      {STAGES.map((stage, i) => {
        // "uploaded" is a finished step (file stored); nothing is in progress until processing starts.
        const settled = recording.status === "ready" || recording.status === "uploaded";
        const done = !failed && (i < current || recording.status === "ready" || (i === current && settled));
        const active = !failed && i === current && !settled;
        const isFailedStep = failed && i === 1;
        const showFailedNode = isFailedStep;
        return (
          <li key={stage.status} className="relative flex gap-3">
            {i < STAGES.length - 1 && (
              <span
                aria-hidden
                className={`absolute top-8 left-[15px] h-[calc(100%-12px)] w-px ${done ? "bg-lilac-400" : "bg-lilac-100"}`}
              />
            )}
            <span
              className={`relative z-10 grid size-8 shrink-0 place-items-center rounded-full ring-4 ring-white ${
                showFailedNode
                  ? "bg-rose-100 text-rose-600"
                  : done || (failed && i === 0)
                    ? "bg-lilac-600 text-white"
                    : active
                      ? "bg-lilac-100 text-lilac-700"
                      : "bg-[#f1eff6] text-ink-soft"
              }`}
            >
              {showFailedNode ? (
                <CircleX className="size-4" aria-hidden />
              ) : done || (failed && i === 0) ? (
                <Check className="size-4" aria-hidden />
              ) : active ? (
                <span className="size-2.5 rounded-full bg-lilac-600 motion-safe:animate-pulse" />
              ) : (
                <span className="text-xs font-semibold">{i + 1}</span>
              )}
            </span>
            <div className="pt-1">
              <p className={`text-sm font-medium ${showFailedNode ? "text-rose-700" : "text-ink"}`}>
                {showFailedNode ? "Processing failed" : stage.label}
                {active && <span className="sr-only"> (in progress)</span>}
              </p>
              <p className="text-[13px] text-ink-muted">
                {showFailedNode ? (recording.error?.message ?? "Processing stopped. The file is kept.") : stage.text}
              </p>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

export function RecordingDetail({ recording, isSample }: { recording: Recording; isSample: boolean }) {
  const { topicName, identities } = useTeacherWorkspace();
  const process = useApiMutation(processRecording);
  const className =
    identities.status === "success"
      ? (identities.data.classes.find((c) => c.class_id === recording.class_id)?.name ?? recording.class_id)
      : recording.class_id;
  const canProcess = recording.status === "uploaded" || recording.status === "failed";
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
          <div className="flex flex-wrap items-center gap-2">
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

      {process.state.status === "error" && (
        <ApiNotice problem={process.state.problem} subject="Recording processing" compact />
      )}
      {process.state.status === "success" && (
        <p role="status" className="rounded-2xl bg-emerald-50 p-3 text-sm text-emerald-800">
          Processing started — status is now “{process.state.data.status}”.
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        <ButtonLink
          href={`/teacher/analysis?recording=${recording.recording_id}`}
          icon={<ScanText className="size-4" aria-hidden />}
        >
          Open analysis
        </ButtonLink>
        {canProcess && (
          <Button
            variant="secondary"
            loading={process.state.status === "pending"}
            icon={<RefreshCw className="size-4" aria-hidden />}
            onClick={() => process.run(recording.recording_id)}
          >
            {recording.status === "failed" ? "Retry processing" : "Start processing"}
          </Button>
        )}
      </div>
      {isSample && (
        <p className="text-xs text-ink-muted">
          This is a sample recording. Actions still call the real backend and report its actual response.
        </p>
      )}
    </div>
  );
}
