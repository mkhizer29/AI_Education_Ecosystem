"use client";

import { useEffect, useEffectEvent, useState } from "react";

import type { Recording } from "@/lib/api/types";
import { type ApiProblem, toProblem } from "../lib/api-problem";
import { getRecording } from "../lib/teacher-api";
import { POLL_INTERVAL_MS, shouldPoll } from "./processing-state";

/**
 * Follows a recording's real status from the backend.
 *
 * - `update(recording)` adopts a fresher copy (e.g. the 202 response from "Process recording").
 * - While the status is `transcribing` or `summarizing`, it re-reads `GET /teacher/recordings/{id}`
 *   every few seconds, one request at a time, and stops on `ready` / `failed` or unmount.
 * - `onChange` lets a parent (e.g. the recordings list) reflect the same status.
 */
export function usePolledRecording(initial: Recording, onChange?: (recording: Recording) => void) {
  const [latest, setLatest] = useState<Recording | null>(null);
  const [pollProblem, setPollProblem] = useState<ApiProblem | null>(null);

  // Prefer whichever copy is newer, so a parent refresh is never overwritten by a stale poll.
  const recording =
    latest && latest.recording_id === initial.recording_id && latest.updated_at >= initial.updated_at
      ? latest
      : initial;

  const update = useEffectEvent((next: Recording) => {
    setLatest(next);
    setPollProblem(null);
    onChange?.(next);
  });
  const fail = useEffectEvent((problem: ApiProblem) => setPollProblem(problem));

  const id = recording.recording_id;
  const polling = shouldPoll(recording.status);

  useEffect(() => {
    if (!polling) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const next = await getRecording(id);
        if (!cancelled) update(next);
      } catch (error) {
        if (!cancelled) fail(toProblem(error));
      } finally {
        if (!cancelled) timer = setTimeout(tick, POLL_INTERVAL_MS);
      }
    };
    timer = setTimeout(tick, POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [id, polling]);

  return {
    recording,
    polling,
    pollProblem,
    update: (next: Recording) => {
      setLatest(next);
      setPollProblem(null);
      onChange?.(next);
    },
  };
}
