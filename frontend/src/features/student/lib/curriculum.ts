"use client";

/**
 * Curriculum reads for the student classroom. Every request goes through the shared typed
 * client (`@/lib/api/client`) against Kabeer's curriculum endpoints (P12) — no local
 * curriculum data.
 */
import { api, unwrap } from "@/lib/api/client";
import type { CurriculumCatalog, DemoIdentities } from "@/lib/api/types";

import { useApiQuery } from "./use-api-query";

export function useCatalog() {
  return useApiQuery("catalog", () => unwrap(api.GET("/api/v1/curriculum/catalog")));
}

export function useTopic(topicId: string | null) {
  return useApiQuery(topicId && `topic:${topicId}`, () =>
    unwrap(
      api.GET("/api/v1/curriculum/topics/{topic_id}", {
        params: { path: { topic_id: topicId! } },
      }),
    ),
  );
}

export function useTopicQuestions(topicId: string | null) {
  return useApiQuery(topicId && `questions:${topicId}`, () =>
    unwrap(
      api.GET("/api/v1/curriculum/topics/{topic_id}/questions", {
        params: { path: { topic_id: topicId! } },
      }),
    ),
  );
}

export function useLesson(lessonId: string | null) {
  return useApiQuery(lessonId && `lesson:${lessonId}`, () =>
    unwrap(
      api.GET("/api/v1/curriculum/lessons/{lesson_id}", {
        params: { path: { lesson_id: lessonId! } },
      }),
    ),
  );
}

export function useQuestion(questionId: string | null) {
  return useApiQuery(questionId && `question:${questionId}`, () =>
    unwrap(
      api.GET("/api/v1/curriculum/questions/{question_id}", {
        params: { path: { question_id: questionId! } },
      }),
    ),
  );
}

/** Seeded demo identities (development only — replaced by real sign-in in S01). */
export function useDemoIdentities() {
  return useApiQuery<DemoIdentities>("dev-identities", () =>
    unwrap(api.GET("/api/v1/dev/identities")),
  );
}

// --- Catalog helpers (board → qualification → subject → topic) ---

export type TopicPath = {
  boardId: string;
  qualificationId: string;
  subjectId: string;
  topicId: string;
};

/** Every topic in the catalog with its full path, in catalog order. */
export function listTopicPaths(catalog: CurriculumCatalog): TopicPath[] {
  return catalog.boards.flatMap((b) =>
    b.qualifications.flatMap((q) =>
      q.subjects.flatMap((s) =>
        s.topics.map((t) => ({
          boardId: b.board_id,
          qualificationId: q.qualification_id,
          subjectId: s.subject_id,
          topicId: t.topic_id,
        })),
      ),
    ),
  );
}

export function findTopicPath(catalog: CurriculumCatalog, topicId: string): TopicPath | null {
  return listTopicPaths(catalog).find((p) => p.topicId === topicId) ?? null;
}
