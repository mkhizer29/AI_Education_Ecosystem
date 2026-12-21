"use client";

import type { EvidenceRef, Recording } from "@/lib/api/types";
import { usePolledRecording } from "../recordings/use-polled-recording";
import { TAChat } from "./ta-chat";

/**
 * Virtual TA for one recording (keyed by recording by its parent). Follows the real processing
 * status, so the chat unlocks when the lesson becomes ready.
 */
export function AssistantPanel({
  recording,
  onJump,
}: {
  recording: Recording;
  onJump?: (evidence: EvidenceRef) => void;
}) {
  const { recording: live, update } = usePolledRecording(recording);
  return <TAChat recording={live} onJump={onJump} onProcessStarted={update} />;
}
