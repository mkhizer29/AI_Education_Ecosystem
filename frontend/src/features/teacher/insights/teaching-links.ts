/**
 * Connects what was taught (P08 lesson summaries) with what students struggled with (P15 class
 * insights), per curriculum concept. Pure functions, unit-tested with `node --test`.
 *
 * Rules (P10):
 * - A lesson counts only if it is linked to the selected topic AND its summary cites a topic
 *   that P08 validated against one of that topic's concepts. A lesson linked to the topic whose
 *   content matches none of its concepts (e.g. a CS lecture under a maths topic) is reported as a
 *   possible mismatch and never linked.
 * - Student-side links are made only from REAL insights (never sample data) with learner evidence.
 * - The result is a revision suggestion, never a claim that the lesson caused the mistakes.
 */
import type { ClassTopicInsights, EvidenceRef, LessonSummary, Recording } from "@/lib/api/types";

type ClassMisconceptionSummary = ClassTopicInsights["misconceptions"][number];

export type LessonInput = {
  recording: Pick<Recording, "recording_id" | "title" | "topic_id" | "status">;
  summary: LessonSummary | null;
};

export type LessonMoment = {
  recordingId: string;
  title: string;
  label: string; // the covered-topic label from the summary
  evidence: EvidenceRef[];
};

export type LessonCoverage = {
  recordingId: string;
  title: string;
  /** concept_id -> moments in this lesson where it was taught */
  concepts: Record<string, LessonMoment[]>;
  /** Linked to the topic, but no covered topic matched its concepts. */
  possibleMismatch: boolean;
};

export type RevisionFocus = {
  misconception: ClassMisconceptionSummary;
  affected: number;
  studentCount: number;
  moments: LessonMoment[];
};

export type PracticeSide =
  | { kind: "real"; focus: RevisionFocus[] }
  | { kind: "no_attempts" } // real insights, nobody has practised yet
  | { kind: "sample" } // sample preview: never linked to real lessons
  | { kind: "unavailable" }; // P15 not available (501) or failed

export function lessonCoverage(topicId: string, lessons: LessonInput[], conceptIds: string[]): LessonCoverage[] {
  return lessons
    .filter((l) => l.recording.topic_id === topicId && l.recording.status === "ready" && l.summary)
    .map(({ recording, summary }) => {
      const concepts: Record<string, LessonMoment[]> = {};
      for (const t of summary?.topics_covered ?? []) {
        if (!t.concept_id || !conceptIds.includes(t.concept_id) || t.evidence.length === 0) continue;
        (concepts[t.concept_id] ??= []).push({
          recordingId: recording.recording_id,
          title: recording.title,
          label: t.label,
          evidence: t.evidence,
        });
      }
      return {
        recordingId: recording.recording_id,
        title: recording.title,
        concepts,
        possibleMismatch: Object.keys(concepts).length === 0,
      };
    });
}

export function hasClassEvidence(data: ClassTopicInsights): boolean {
  return data.students_with_attempts > 0 || (data.students_with_tutor_activity ?? 0) > 0 || data.misconceptions.length > 0;
}

export function practiceSide(
  insights:
    | { status: "success"; data: ClassTopicInsights; isSample: boolean }
    | { status: "loading" | "idle" | "error" },
  coverage: LessonCoverage[],
): PracticeSide | null {
  if (insights.status !== "success") return insights.status === "error" ? { kind: "unavailable" } : null;
  if (insights.isSample) return { kind: "sample" };
  const data = insights.data;
  if (!hasClassEvidence(data)) return { kind: "no_attempts" };
  const focus = data.misconceptions
    .map((m) => ({
      misconception: m,
      affected: m.affected_student_ids.length,
      studentCount: data.student_count,
      moments: m.concept_id ? coverage.flatMap((c) => c.concepts[m.concept_id as string] ?? []) : [],
    }))
    .sort((a, b) => b.affected - a.affected || b.misconception.occurrences - a.misconception.occurrences);
  return { kind: "real", focus };
}

/** Share of the class with this misconception, as a whole percentage (0 when the class is empty). */
export function affectedShare(affected: number, studentCount: number): number {
  return studentCount > 0 ? Math.round((affected / studentCount) * 100) : 0;
}

/** Deep link into the revision form, preselecting students, topic and misconception. */
export function assignHref(topicId: string, studentIds: string[], misconceptionId?: string | null): string {
  const params = new URLSearchParams({ topic: topicId });
  if (studentIds.length) params.set("students", studentIds.join(","));
  if (misconceptionId) params.set("misconception", misconceptionId);
  return `/teacher/assignments?${params.toString()}`;
}
