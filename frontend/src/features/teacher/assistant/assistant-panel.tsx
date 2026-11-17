"use client";

import type { EvidenceRef, Recording } from "@/lib/api/types";
import { TAChat } from "./ta-chat";

/** Virtual TA for one recording; keyed by recording so each lesson has its own conversation. */
export function AssistantPanel({
  recording,
  onJump,
}: {
  recording: Recording;
  onJump?: (evidence: EvidenceRef) => void;
}) {
  return <TAChat recordingId={recording.recording_id} recordingTitle={recording.title} onJump={onJump} />;
}
