"use client";

import { listRecordings } from "../lib/teacher-api";
import { useTeacherWorkspace } from "../lib/teacher-context";
import { useApiQuery } from "../lib/use-api-query";

/**
 * The acting teacher's recordings across all their classes (P07, real backend data).
 * The API already returns them newest first. No sample fallback: this endpoint is implemented.
 */
export function useRecordings() {
  const { teacherId } = useTeacherWorkspace();
  return useApiQuery(`recordings:${teacherId}`, () => listRecordings(teacherId));
}
