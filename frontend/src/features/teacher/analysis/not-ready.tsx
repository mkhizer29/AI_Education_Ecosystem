"use client";

import { CircleX, FileText, LoaderCircle } from "lucide-react";

import type { Recording } from "@/lib/api/types";
import { EmptyState } from "../components/empty-state";
import { processingMessage, shouldPoll } from "../recordings/processing-state";
import { ProcessControl } from "../recordings/recording-detail";

/** Shown instead of a transcript/summary that the backend hasn't produced (yet). */
export function NotReady({
  recording,
  what,
  onStarted,
}: {
  recording: Recording;
  /** e.g. "transcript", "summary". */
  what: string;
  onStarted: (recording: Recording) => void;
}) {
  const processing = shouldPoll(recording.status);
  const failed = recording.status === "failed";
  return (
    <EmptyState
      icon={
        processing ? (
          <LoaderCircle className="size-5 motion-safe:animate-spin" aria-hidden />
        ) : failed ? (
          <CircleX className="size-5" aria-hidden />
        ) : (
          <FileText className="size-5" aria-hidden />
        )
      }
      title={processing ? `The ${what} is on its way` : failed ? "Processing failed" : `No ${what} yet`}
      description={processingMessage(recording)}
      action={processing ? undefined : <ProcessControl recording={recording} onStarted={onStarted} />}
    />
  );
}
