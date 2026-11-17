"use client";

import type { Recording } from "@/lib/api/types";
import { SAMPLE_RECORDINGS } from "../demo/sample-data";
import { listRecordings } from "../lib/teacher-api";
import { useTeacherWorkspace } from "../lib/teacher-context";
import { useApiQuery } from "../lib/use-api-query";

/** The acting teacher's recordings (P07). Sample data only with preview on and a 501 response. */
export function useRecordings() {
  const { teacherId, classId } = useTeacherWorkspace();
  return useApiQuery(
    `recordings:${teacherId}:${classId}`,
    async () => {
      const list = await listRecordings(teacherId, classId);
      return { recordings: sortByNewest(list.recordings) };
    },
    { sample: SAMPLE_RECORDINGS },
  );
}

export function sortByNewest(recordings: Recording[]): Recording[] {
  return [...recordings].sort((a, b) => b.created_at.localeCompare(a.created_at));
}
