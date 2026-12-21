/**
 * Pure rules for the System health page (S07). No runtime imports so `npm test` can run them.
 */
import type { AiUsage, OpsStatus } from "@/lib/api/types";

export const REFRESH_MS = 30_000;

export const LEVEL_LABEL: Record<OpsStatus["level"], string> = {
  ok: "Everything is working",
  warning: "Working, with warnings",
  critical: "Needs attention now",
};

export const COMPONENT_LABEL: Record<OpsStatus["components"][number]["name"], string> = {
  database: "Database",
  storage: "File storage",
  llm: "AI (text)",
  speech_to_text: "AI (speech)",
  ffmpeg: "Audio tools (FFmpeg)",
};

export const JOB_LABEL: Record<OpsStatus["jobs"][number]["kind"], string> = {
  recordings: "Lesson recordings",
  documents: "Documents",
  transcript_views: "Transcript translations",
  coverage: "Lesson coverage",
};

const FEATURE_LABEL: Record<string, string> = {
  transcription: "Transcription",
  lesson_summary: "Lesson summary",
  lesson_notes: "Lesson summary (parts)",
  transcript_mixed: "Transcript in English + Roman Urdu",
  transcript_english: "Transcript in English",
  teacher_answer: "Virtual TA (one lesson)",
  library_answer: "Virtual TA (everything)",
  question_keywords: "Virtual TA (search words)",
  teaching_feedback: "Teaching feedback",
  lesson_events: "Coverage (finding moments)",
  event_links: "Coverage (matching objectives)",
  student_tutor: "Student tutor",
};

/** Known features by name; anything new still reads well ("new_feature" → "New feature"). */
export function featureLabel(feature: string): string {
  const text = FEATURE_LABEL[feature] ?? feature.replace(/_/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

const OUTCOME_LABEL: Record<string, string> = {
  ok: "Worked",
  held_back: "Held back (free limit)",
  rate_limited: "Refused: too many requests",
  timeout: "Took too long",
  unreachable: "Couldn't connect",
  auth: "API key rejected",
  bad_output: "Unusable answer",
  error: "Provider error",
};

export const outcomeLabel = (outcome: string) => OUTCOME_LABEL[outcome] ?? featureLabel(outcome);

export function formatMs(ms: number | null | undefined): string {
  if (ms == null) return "—";
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
}

/** 950 → "950"; 12 400 → "12.4K"; 3 100 000 → "3.1M". */
export function compact(n: number): string {
  if (n < 10_000) return n.toLocaleString("en-GB");
  const [value, unit] = n < 999_500 ? [n / 1000, "K"] : [n / 1_000_000, "M"];
  return `${value >= 100 ? Math.round(value) : Number(value.toFixed(1))}${unit}`;
}

export function costText(usage: Pick<AiUsage, "estimated_cost_usd">, priced: boolean): string {
  if (!priced) return "Free tier: nothing billed";
  return `About $${usage.estimated_cost_usd.toFixed(usage.estimated_cost_usd < 1 ? 4 : 2)}`;
}

export function tokens(usage: Pick<AiUsage, "prompt_tokens" | "completion_tokens">): number {
  return usage.prompt_tokens + usage.completion_tokens;
}

/** "0.4%"; "—" without requests. */
export function errorShare(requests: Pick<OpsStatus["requests"], "requests" | "server_errors">): string {
  if (requests.requests === 0) return "—";
  const share = (requests.server_errors / requests.requests) * 100;
  return share === 0 ? "0%" : share < 0.1 ? "<0.1%" : `${share.toFixed(1)}%`;
}

/** A round axis maximum (1, 2 or 5 × a power of ten) and its three ticks. */
export function axis(max: number): { max: number; ticks: number[] } {
  if (max <= 0) return { max: 1, ticks: [0, 1] };
  const power = 10 ** Math.floor(Math.log10(max));
  const top = [1, 2, 5, 10].map((m) => m * power).find((value) => value >= max) as number;
  return { max: top, ticks: [0, top / 2, top] };
}

/** "2026-12-01" → "1 Dec" (days are UTC, so no time zone shift). */
export function dayLabel(date: string): string {
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(
    new Date(`${date}T00:00:00Z`),
  );
}

/** "/api/v1/teacher/recordings/{recording_id}" → "/teacher/recordings/{recording_id}". */
export const shortRoute = (route: string) => route.replace(/^\/api\/v1/, "") || route;

export function uptime(startedAt: string, now: string): string {
  const minutes = Math.max(0, Math.floor((Date.parse(now) - Date.parse(startedAt)) / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? `${hours} h ${minutes % 60} min` : `${Math.floor(hours / 24)} days`;
}
