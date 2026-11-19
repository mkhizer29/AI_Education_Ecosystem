/**
 * Teaching feedback (P10) rules for the Lesson Analysis "Feedback" tab. Pure functions so they can
 * be unit-tested with `node --test` (type-only imports, no React).
 */
import type { RecordingStatus, TeachingFeedback, TeachingObservation } from "@/lib/api/types";
import type { ApiProblem } from "../lib/api-problem";

/** How often to re-read while another request is generating this recording's feedback. */
export const FEEDBACK_POLL_MS = 4000;

export type FeedbackStage =
  | { stage: "processing_required" } // recording not ready: process it first
  | { stage: "loading" }
  | { stage: "not_generated" } // ready, nothing stored: offer "Generate"
  | { stage: "generating"; byThisPage: boolean } // AI request in flight (here or elsewhere)
  | { stage: "ready"; feedback: TeachingFeedback; isSample: boolean }
  | { stage: "generate_failed"; problem: ApiProblem } // POST failed: nothing was saved
  | { stage: "error"; problem: ApiProblem }; // GET failed for another reason

type ReadState =
  | { status: "idle" | "loading" }
  | { status: "success"; data: TeachingFeedback; isSample: boolean }
  | { status: "error"; problem: ApiProblem };

type GenerateState = { status: "idle" | "pending" | "success" } | { status: "error"; problem: ApiProblem };

/** One place that decides what the Feedback tab shows. */
export function feedbackStage(
  recordingStatus: RecordingStatus,
  read: ReadState,
  generate: GenerateState,
): FeedbackStage {
  if (recordingStatus !== "ready") return { stage: "processing_required" };
  if (generate.status === "pending") return { stage: "generating", byThisPage: true };
  if (read.status === "success") return { stage: "ready", feedback: read.data, isSample: read.isSample };
  if (read.status !== "error") return { stage: "loading" };
  const reason = read.problem.kind === "conflict" ? read.problem.reason : undefined;
  if (reason === "feedback_generating") return { stage: "generating", byThisPage: false };
  if (generate.status === "error") {
    // Someone else (another tab) started it first: wait for theirs instead of showing an error.
    if (generate.problem.kind === "conflict" && generate.problem.reason === "already_generating") {
      return { stage: "generating", byThisPage: false };
    }
    return { stage: "generate_failed", problem: generate.problem };
  }
  if (reason === "feedback_not_generated") return { stage: "not_generated" };
  if (reason === "not_ready") return { stage: "processing_required" };
  return { stage: "error", problem: read.problem };
}

/** Evidenced observations first, then tentative suggestions (each list keeps the server order). */
export function splitFeedback(observations: TeachingObservation[]) {
  return {
    observed: observations.filter((o) => o.kind === "observation"),
    suggestions: observations.filter((o) => o.kind === "suggestion"),
  };
}

/**
 * True when the lesson is linked to a curriculum topic with objectives but none of the feedback
 * could be tied to them: the recording is probably linked to the wrong topic (e.g. a Computer
 * Science lecture uploaded under a Mathematics topic). Never true without observations.
 */
export function topicMismatch(
  feedback: Pick<TeachingFeedback, "observations">,
  recordingTopicId: string | null | undefined,
  objectiveIds: string[],
): boolean {
  if (!recordingTopicId || objectiveIds.length === 0 || feedback.observations.length === 0) return false;
  return !feedback.observations.some((o) => o.objective_id && objectiveIds.includes(o.objective_id));
}

/** Human message for a failed generation, with the wait time when rate-limited. */
export function generateFailureHint(problem: ApiProblem): string {
  if (problem.kind === "unavailable" && problem.reason === "rate_limited") {
    return problem.retryAfterSeconds
      ? `The free-tier AI limit for this minute is used up. Try again in about ${problem.retryAfterSeconds} seconds.`
      : "The free-tier AI limit for this minute is used up. Wait a minute, then try again.";
  }
  return problem.message;
}
