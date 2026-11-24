/**
 * Pure rules for the P08 processing UI, derived only from the backend's `Recording`
 * (status + error code). No local "fake ready" state: the UI shows what the API reports.
 * Kept free of runtime imports so `npm test` can exercise it directly.
 */
import type { Recording, RecordingStatus } from "@/lib/api/types";

/** How often to re-read a recording while it is transcribing or summarising. */
export const POLL_INTERVAL_MS = 3000;

type StatusOnly = Pick<Recording, "status"> & { error?: Recording["error"] };

export function shouldPoll(status: RecordingStatus): boolean {
  return status === "transcribing" || status === "summarizing";
}

/** Which stage a failed recording stopped in (from the backend's error code). */
export function failedStage(recording: StatusOnly): "transcription" | "summarization" | null {
  if (recording.status !== "failed") return null;
  return recording.error?.code?.startsWith("summarization") ? "summarization" : "transcription";
}

/** The transcript is stored once transcription finishes (it survives a summary failure). */
export function transcriptAvailable(recording: StatusOnly): boolean {
  return (
    recording.status === "summarizing" ||
    recording.status === "ready" ||
    failedStage(recording) === "summarization"
  );
}

export function summaryAvailable(recording: StatusOnly): boolean {
  return recording.status === "ready";
}

/** The action a teacher can take now, if any. */
export function processAction(recording: StatusOnly): { label: string; retry: boolean } | null {
  if (recording.status === "uploaded") return { label: "Process recording", retry: false };
  if (recording.status === "failed") return { label: "Retry processing", retry: true };
  return null;
}

/** One-line explanation of where processing is. */
export function processingMessage(recording: StatusOnly): string {
  switch (recording.status) {
    case "uploaded":
      return "This recording hasn't been processed yet. Process it to get a transcript and summary.";
    case "transcribing":
      return "Transcribing the lesson audio… This page updates automatically.";
    case "summarizing":
      return "Transcript ready. Writing the lesson summary… This page updates automatically.";
    case "ready":
      return "Transcript and summary are ready.";
    case "failed":
      return recording.error?.message
        ? `Processing failed: ${recording.error.message}`
        : "Processing failed. The recording is kept; you can retry.";
  }
}
