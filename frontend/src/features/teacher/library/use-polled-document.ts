"use client";

import { useEffect, useEffectEvent, useState } from "react";

import type { LibraryDocument } from "@/lib/api/types";
import { type ApiProblem, toProblem } from "../lib/api-problem";
import { getDocument } from "../lib/teacher-api";

const POLL_INTERVAL_MS = 1500;

/** Follows a document's real status while its text is being read, then stops. */
export function usePolledDocument(initial: LibraryDocument, onChange?: (document: LibraryDocument) => void) {
  const [latest, setLatest] = useState<LibraryDocument | null>(null);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const document =
    latest && latest.document_id === initial.document_id && latest.updated_at >= initial.updated_at ? latest : initial;

  const adopt = (next: LibraryDocument) => {
    setLatest(next);
    setProblem(null);
    onChange?.(next);
  };
  const onPoll = useEffectEvent(adopt);
  const onFail = useEffectEvent((p: ApiProblem) => setProblem(p));

  const { document_id: id, teacher_id: teacherId } = document;
  const polling = document.status === "processing";

  useEffect(() => {
    if (!polling) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      try {
        const next = await getDocument(id, teacherId);
        if (!cancelled) onPoll(next);
      } catch (error) {
        if (!cancelled) onFail(toProblem(error));
      } finally {
        if (!cancelled) timer = setTimeout(tick, POLL_INTERVAL_MS);
      }
    };
    timer = setTimeout(tick, POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [id, teacherId, polling]);

  return { document, polling, problem, update: adopt };
}
