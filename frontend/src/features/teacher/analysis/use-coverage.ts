"use client";

import { useEffect, useEffectEvent, useState } from "react";

import type { LessonCoverage } from "@/lib/api/types";
import { getCoverage } from "../lib/teacher-api";
import { useApiQuery } from "../lib/use-api-query";
import { COVERAGE_POLL_MS } from "./coverage-state";

/** Reads stored coverage and follows it while a report is being made. Never calls the AI. */
export function useCoverage(recordingId: string, teacherId: string, enabled: boolean) {
  const query = useApiQuery(enabled ? `coverage:${recordingId}` : null, () => getCoverage(recordingId, teacherId));
  const [latest, setLatest] = useState<LessonCoverage | null>(null);
  const data = latest?.recording_id === recordingId ? latest : query.status === "success" ? query.data : null;
  const generating = data?.status === "generating";
  const adopt = useEffectEvent((next: LessonCoverage) => setLatest(next));

  useEffect(() => {
    if (!generating) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const next = await getCoverage(recordingId, teacherId);
        if (!cancelled) adopt(next);
      } catch {
        // Keep the last known state and try again: the job runs on the server.
      } finally {
        if (!cancelled) timer = setTimeout(tick, COVERAGE_POLL_MS);
      }
    };
    timer = setTimeout(tick, COVERAGE_POLL_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [generating, recordingId, teacherId]);

  return {
    read: data ? ({ status: "success", data } as const) : query,
    update: (next: LessonCoverage) => setLatest(next),
    reload: async () => {
      setLatest(null);
      query.reload();
    },
  };
}
