/**
 * Lesson coverage (T03) rules for the Lesson Analysis "Coverage" tab. Pure functions so they can
 * be unit-tested with `node --test` (type-only imports, no React).
 */
import type {
  LessonCoverage,
  LessonCoverageReport,
  LessonEvent,
  RecordingLessonPlan,
  ObjectiveStatus,
  PlanObjectiveInput,
  RecordingStatus,
  TranscriptLimit,
} from "@/lib/api/types";
import type { ApiProblem } from "../lib/api-problem";

export const COVERAGE_POLL_MS = 3000;
export const MAX_PLAN = 12;
export const MAX_OBJECTIVE_CHARS = 300;

type Tone = "success" | "info" | "neutral" | "warning" | "unknown";

/** Suspected gaps and missing evidence have different words AND different looks: never mixed up. */
export const STATUS_VIEW: Record<ObjectiveStatus, { label: string; tone: Tone; help: string }> = {
  covered: { label: "Covered", tone: "success", help: "Taught, with an example or exercise" },
  practice_not_found: { label: "No practice found", tone: "info", help: "Explained, but no example or exercise found" },
  mentioned: { label: "Only mentioned", tone: "neutral", help: "Words were said, no teaching moment found" },
  possible_gap: { label: "Possible gap", tone: "warning", help: "Not found in a clear transcript" },
  insufficient_evidence: {
    label: "Can't tell",
    tone: "unknown",
    help: "The transcript can't show whether it was taught",
  },
};

export const STATUS_ORDER: ObjectiveStatus[] = [
  "covered",
  "practice_not_found",
  "mentioned",
  "possible_gap",
  "insufficient_evidence",
];

export const LIMIT_LABEL: Record<TranscriptLimit, string> = {
  little_speech: "Very little clear speech was transcribed.",
  unclear_speech: "Many lines are hard to hear.",
  long_gaps: "There are long parts without transcribed speech.",
  untranslated_speech: "Many lines have no English version yet. Generate the English transcript view, then run this again.",
  no_moments_found: "No teaching moments could be picked out.",
  different_subject:
    "The lesson seems to be about a different subject from its linked topic. Check the topic, or write your own plan.",
};

export const EVENT_GROUPS: { kind: LessonEvent["kind"]; title: string }[] = [
  { kind: "concept", title: "Ideas explained" },
  { kind: "example", title: "Examples" },
  { kind: "exercise", title: "Exercises and questions" },
];

/** How many objectives have each status, in display order, without empty ones. */
export function statusCounts(report: Pick<LessonCoverageReport, "objectives">) {
  return STATUS_ORDER.map((status) => ({
    status,
    count: report.objectives.filter((o) => o.status === status).length,
  })).filter((c) => c.count > 0);
}

export type CoverageStage =
  | { stage: "processing_required" }
  | { stage: "loading" }
  | { stage: "error"; problem: ApiProblem }
  | { stage: "not_generated" }
  | { stage: "generating"; report: LessonCoverageReport | null }
  | { stage: "failed"; message: string; report: LessonCoverageReport | null }
  | { stage: "ready"; report: LessonCoverageReport; stale: boolean };

/** One place that decides what the Coverage tab shows. */
export function coverageStage(
  recordingStatus: RecordingStatus,
  read: { status: "idle" | "loading" } | { status: "error"; problem: ApiProblem } | { status: "success"; data: LessonCoverage },
): CoverageStage {
  if (recordingStatus !== "ready") return { stage: "processing_required" };
  if (read.status === "error") return { stage: "error", problem: read.problem };
  if (read.status !== "success") return { stage: "loading" };
  const { status, report, stale, error } = read.data;
  if (status === "generating") return { stage: "generating", report: report ?? null };
  if (status === "failed") {
    return { stage: "failed", message: error?.message ?? "The comparison failed. Try again.", report: report ?? null };
  }
  if (status === "ready" && report) return { stage: "ready", report, stale };
  return { stage: "not_generated" };
}

export function planSourceText(plan: Pick<RecordingLessonPlan, "source">): string {
  if (plan.source === "teacher") return "Your plan for this lesson";
  if (plan.source === "topic") return "From the lesson's curriculum topic";
  return "No plan yet: this lesson has no curriculum topic";
}

/** The editor's fields: chosen curriculum objectives, plus the teacher's own lines. */
export type PlanDraft = { objectiveIds: string[]; own: string };

export function draftFromPlan(plan: Pick<RecordingLessonPlan, "objectives">): PlanDraft {
  return {
    objectiveIds: plan.objectives.flatMap((o) => (o.objective_id ? [o.objective_id] : [])),
    own: plan.objectives.filter((o) => !o.objective_id).map((o) => o.text).join("\n"),
  };
}

export function ownLines(own: string): string[] {
  return own.split("\n").map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean);
}

export function planBody(draft: PlanDraft): PlanObjectiveInput[] {
  return [
    ...draft.objectiveIds.map((objective_id) => ({ objective_id })),
    ...ownLines(draft.own).map((text) => ({ text })),
  ];
}

export function planProblem(draft: PlanDraft): string | null {
  const lines = ownLines(draft.own);
  const total = draft.objectiveIds.length + lines.length;
  if (total === 0) return "Choose or write at least one objective.";
  if (total > MAX_PLAN) return `Use at most ${MAX_PLAN} objectives (you have ${total}).`;
  if (lines.some((line) => line.length > MAX_OBJECTIVE_CHARS)) {
    return `Keep each objective under ${MAX_OBJECTIVE_CHARS} characters.`;
  }
  if (new Set(lines.map((line) => line.toLowerCase())).size !== lines.length) return "Two of your lines are the same.";
  return null;
}
