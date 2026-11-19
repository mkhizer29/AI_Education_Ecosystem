"use client";

/**
 * Student annotations for a practice attempt, saved to the server (P15
 * `PUT /practice/attempts/{id}/annotations`, which replaces the whole list).
 *
 * Reuses the P04 stroke model (pen, highlighter, eraser, undo, clear). Changes are saved after
 * a short pause. Only the newest save counts: a response for an older save never overwrites
 * newer marks, and saves never overlap. If a save fails, the status says so and offers a retry —
 * unsaved marks are never shown as saved.
 */
import { useCallback, useEffect, useRef, useState } from "react";

import type { Annotation, Attempt } from "@/lib/api/types";

import {
  addStroke,
  clearAll,
  EMPTY,
  eraseAt,
  undo,
  type AnnotationState,
  type Point,
  type Stroke,
} from "../whiteboard/annotations";
import type { AnnotationsApi } from "../whiteboard/use-annotations";
import {
  annotationIdFor,
  buildAnnotationList,
  splitAnnotations,
  type StrokeMeta,
  type Surface,
} from "./practice-annotations";

export const SAVE_DELAY_MS = 700;
export type SaveStatus = "saved" | "pending" | "saving" | "error";

type Boards = Record<Surface, AnnotationState>;

function initial(attempt: Attempt) {
  const split = splitAnnotations(attempt.annotations);
  return {
    attemptId: attempt.attempt_id,
    boards: {
      question: { strokes: split.strokes.question, history: [] },
      whiteboard: { strokes: split.strokes.whiteboard, history: [] },
    } as Boards,
    meta: split.meta,
    others: split.others,
  };
}

export function usePracticeAnnotations({
  attempt,
  save,
  readOnly,
}: {
  attempt: Attempt;
  save: (attemptId: string, annotations: Annotation[]) => Promise<unknown>;
  readOnly: boolean;
}) {
  const [store, setStore] = useState(() => initial(attempt));
  const [version, setVersion] = useState(0);
  const [status, setStatus] = useState<SaveStatus>("saved");
  const latest = useRef(0); // bumped on every change
  const saving = useRef(false);
  const again = useRef(false);
  const storeRef = useRef(store);

  // A different attempt (e.g. "Practise again"): load its saved annotations.
  let current = store;
  if (store.attemptId !== attempt.attempt_id) {
    current = initial(attempt);
    setStore(current);
    setStatus("saved");
  }

  useEffect(() => {
    storeRef.current = store;
  }, [store]);

  const update = useCallback(
    (surface: Surface, fn: (s: AnnotationState) => AnnotationState) => {
      if (readOnly) return;
      setStore((prev) => {
        const next = fn(prev.boards[surface]);
        if (next === prev.boards[surface]) return prev;
        latest.current += 1;
        return { ...prev, boards: { ...prev.boards, [surface]: next } };
      });
      setVersion((v) => v + 1);
      setStatus("pending");
    },
    [readOnly],
  );

  // Kept in a ref so the save loop always uses the latest `save` and can call itself.
  const flushRef = useRef<() => Promise<void>>(async () => {});
  useEffect(() => {
    flushRef.current = async () => {
      if (saving.current) {
        again.current = true; // save the newest state right after this one
        return;
      }
      saving.current = true;
      const mySeq = latest.current;
      const s = storeRef.current;
      const list = buildAnnotationList(
        { question: s.boards.question.strokes, whiteboard: s.boards.whiteboard.strokes },
        s.meta,
        s.others,
      );
      setStatus("saving");
      try {
        await save(s.attemptId, list);
        if (mySeq === latest.current) setStatus("saved");
        else again.current = true; // newer marks arrived while saving
      } catch {
        if (mySeq === latest.current) setStatus("error");
        else again.current = true;
      } finally {
        saving.current = false;
        if (again.current) {
          again.current = false;
          void flushRef.current();
        }
      }
    };
  }, [save]);

  // Debounced save after each change.
  useEffect(() => {
    if (version === 0) return;
    const id = window.setTimeout(() => void flushRef.current(), SAVE_DELAY_MS);
    return () => window.clearTimeout(id);
  }, [version]);

  const api = (surface: Surface): AnnotationsApi => {
    const board = current.boards[surface] ?? EMPTY;
    return {
      strokes: board.strokes,
      canUndo: !readOnly && board.history.length > 0,
      add: (stroke: Stroke) => {
        if (readOnly) return;
        const meta: StrokeMeta = { annotationId: annotationIdFor(stroke.id), createdAt: new Date().toISOString() };
        current.meta.set(stroke.id, meta);
        update(surface, (s) => addStroke(s, stroke));
      },
      erase: (point: Point, gesture: string) => update(surface, (s) => eraseAt(s, point, gesture)),
      undo: () => update(surface, undo),
      clear: () => update(surface, clearAll),
    };
  };

  return {
    question: api("question"),
    whiteboard: api("whiteboard"),
    status,
    retry: () => void flushRef.current(),
  };
}
