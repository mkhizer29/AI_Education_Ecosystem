"use client";

import { createContext, type ReactNode, useContext, useMemo, useState } from "react";

import type {
  CurriculumCatalog,
  DemoIdentities,
  TopicDetail,
  TopicSummary,
  UserSummary,
} from "@/lib/api/types";
import { DEMO } from "@/lib/demo";
import { getCatalog, getIdentities, getTopic } from "./teacher-api";
import { type Query, useApiQuery } from "./use-api-query";

type TeacherWorkspace = {
  /** Acting teacher. No login in the prototype (S01); IDs come from the seed. */
  teacherId: string;
  classId: string;
  topicId: string;
  setTopicId: (topicId: string) => void;
  identities: Query<DemoIdentities>;
  teacher: UserSummary | null;
  catalog: Query<CurriculumCatalog>;
  topics: TopicSummary[];
  topic: Query<TopicDetail>;
  topicName: (topicId: string | null | undefined) => string;
};

const TeacherWorkspaceContext = createContext<TeacherWorkspace | null>(null);

export function TeacherWorkspaceProvider({ children }: { children: ReactNode }) {
  const [topicId, setTopicId] = useState<string>(DEMO.topicId);
  const identities = useApiQuery("dev-identities", getIdentities);
  const catalog = useApiQuery("catalog", getCatalog);
  const topic = useApiQuery(`topic:${topicId}`, () => getTopic(topicId));

  const value = useMemo<TeacherWorkspace>(() => {
    const topics =
      catalog.status === "success"
        ? catalog.data.boards.flatMap((b) =>
            b.qualifications.flatMap((q) => q.subjects.flatMap((s) => s.topics)),
          )
        : [];
    const teacher =
      identities.status === "success"
        ? (identities.data.teachers.find((t) => t.user_id === DEMO.teacherId) ?? null)
        : null;
    return {
      teacherId: DEMO.teacherId,
      classId: DEMO.classId,
      topicId,
      setTopicId,
      identities,
      teacher,
      catalog,
      topics,
      topic,
      topicName: (id) => {
        if (!id) return "Not linked to a topic";
        return topics.find((t) => t.topic_id === id)?.name ?? id;
      },
    };
  }, [catalog, identities, topic, topicId]);

  return (
    <TeacherWorkspaceContext.Provider value={value}>{children}</TeacherWorkspaceContext.Provider>
  );
}

export function useTeacherWorkspace(): TeacherWorkspace {
  const value = useContext(TeacherWorkspaceContext);
  if (!value) throw new Error("useTeacherWorkspace must be used inside <TeacherWorkspaceProvider>");
  return value;
}
