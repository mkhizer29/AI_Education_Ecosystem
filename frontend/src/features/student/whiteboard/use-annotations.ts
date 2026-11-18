"use client";

import { useCallback, useEffect, useState } from "react";

import {
  addStroke,
  clearAll,
  eraseAt,
  loadAnnotations,
  saveAnnotations,
  undo,
  type AnnotationState,
  type Point,
  type Stroke,
} from "./annotations";

/**
 * Annotation state for one surface, saved to sessionStorage under `storageKey`. When the key
 * changes (another lesson, a new instructor session) the matching saved notes are loaded, so
 * surfaces never share drawings.
 */
export function useAnnotations(storageKey: string) {
  const [store, setStore] = useState(() => ({ key: storageKey, data: loadAnnotations(storageKey) }));

  // Key changed during render: switch to that key's notes (React's "adjust state on prop
  // change" pattern; avoids showing the previous surface's strokes for a frame).
  let current = store;
  if (store.key !== storageKey) {
    current = { key: storageKey, data: loadAnnotations(storageKey) };
    setStore(current);
  }

  useEffect(() => {
    saveAnnotations(store.key, store.data);
  }, [store]);

  const update = useCallback(
    (fn: (s: AnnotationState) => AnnotationState) =>
      setStore((prev) => {
        const data = fn(prev.data);
        return data === prev.data ? prev : { key: prev.key, data };
      }),
    [],
  );

  return {
    strokes: current.data.strokes,
    canUndo: current.data.history.length > 0,
    add: useCallback((stroke: Stroke) => update((s) => addStroke(s, stroke)), [update]),
    erase: useCallback(
      (point: Point, gesture: string) => update((s) => eraseAt(s, point, gesture)),
      [update],
    ),
    undo: useCallback(() => update(undo), [update]),
    clear: useCallback(() => update(clearAll), [update]),
  };
}

export type AnnotationsApi = ReturnType<typeof useAnnotations>;
