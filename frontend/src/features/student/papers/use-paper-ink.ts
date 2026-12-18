"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { api, ApiError, unwrap } from "@/lib/api/client";

import { toApiError } from "../lib/use-api-query";
import { asMarks, EMPTY_PAGE, sameMarks, type Mark, type PageInk } from "./ink-model";

const AUTOSAVE_MS = 1000;

export type InkStatus =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "saved" }
  | { kind: "unsaved" }
  | { kind: "saving" }
  | { kind: "conflict"; page: number }
  | { kind: "error"; message: string };

type Saved = { marks: Mark[]; version: number | null; height: number };

/**
 * The student's annotation layer for one paper session (E02): marks per page, loaded once, saved
 * per page a moment after each change, and on demand before a snapshot is sent. A page saved
 * from another tab first answers 409; this tab then stops saving that page until it reloads.
 */
export function usePaperInk(sessionId: string | null, studentId: string) {
  const [pages, setPages] = useState<Record<number, PageInk>>({});
  const [status, setStatus] = useState<InkStatus>({ kind: "idle" });
  const [loadError, setLoadError] = useState<ApiError | null>(null);
  const saved = useRef<Record<number, Saved>>({});
  const heights = useRef<Record<number, number>>({});
  const latest = useRef(pages);
  const busy = useRef(false);
  const blocked = useRef<Set<number>>(new Set());

  useLayoutEffect(() => {
    latest.current = pages;
  }, [pages]);

  const load = useCallback(async () => {
    if (!sessionId) return;
    try {
      const ink = await unwrap(
        api.GET("/api/v1/papers/sessions/{session_id}/ink", {
          params: { path: { session_id: sessionId }, query: { student_id: studentId } },
        }),
      );
      const next: Record<number, PageInk> = {};
      saved.current = {};
      for (const page of ink.pages) {
        const marks = asMarks(page.marks);
        next[page.page] = { ...EMPTY_PAGE, marks };
        saved.current[page.page] = { marks, version: page.version, height: page.page_height };
      }
      blocked.current = new Set();
      setPages(next);
      setLoadError(null);
      setStatus({ kind: "saved" });
    } catch (err) {
      setLoadError(toApiError(err));
      setStatus({ kind: "error", message: toApiError(err).message });
    }
  }, [sessionId, studentId]);

  useEffect(() => {
    // Loading state comes from `status` starting as idle → saved/error once this resolves.
    let cancelled = false;
    void Promise.resolve().then(() => {
      if (!cancelled) return load();
    });
    return () => {
      cancelled = true;
    };
  }, [load]);

  const dirtyPages = useCallback(() => {
    return Object.entries(latest.current)
      .map(([page, ink]) => [Number(page), ink] as const)
      .filter(([page, ink]) => !blocked.current.has(page) && !sameMarks(ink.marks, saved.current[page]?.marks ?? []));
  }, []);

  const flush = useCallback(async (): Promise<boolean> => {
    if (!sessionId || busy.current) return false;
    const dirty = dirtyPages();
    if (dirty.length === 0) return true;
    busy.current = true;
    setStatus({ kind: "saving" });
    try {
      for (const [page, ink] of dirty) {
        const base = saved.current[page];
        const height = heights.current[page] ?? base?.height ?? 1414;
        try {
          const result = await unwrap(
            api.PUT("/api/v1/papers/sessions/{session_id}/ink/{page}", {
              params: { path: { session_id: sessionId, page } },
              body: { student_id: studentId, version: base?.version ?? null, page_height: height, marks: ink.marks },
            }),
          );
          saved.current[page] = { marks: ink.marks, version: result.version, height: result.page_height };
        } catch (err) {
          const error = toApiError(err);
          if (error.status === 409 && error.details?.reason === "stale_version") {
            blocked.current.add(page);
            setStatus({ kind: "conflict", page });
            return false;
          }
          throw error;
        }
      }
      setStatus(dirtyPages().length ? { kind: "unsaved" } : { kind: "saved" });
      return true;
    } catch (err) {
      setStatus({ kind: "error", message: toApiError(err).message });
      return false;
    } finally {
      busy.current = false;
    }
  }, [sessionId, studentId, dirtyPages]);

  useEffect(() => {
    if (status.kind !== "unsaved") return;
    const timer = window.setTimeout(() => void flush(), AUTOSAVE_MS);
    return () => window.clearTimeout(timer);
  }, [status, pages, flush]);

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") void flush();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, [flush]);

  const update = useCallback((page: number, change: (ink: PageInk) => PageInk) => {
    setPages((prev) => {
      const before = prev[page] ?? EMPTY_PAGE;
      const after = change(before);
      return after === before ? prev : { ...prev, [page]: after };
    });
    setStatus((s) => (s.kind === "conflict" || s.kind === "loading" ? s : { kind: "unsaved" }));
  }, []);

  const submitSnapshot = useCallback(
    async (page: number, paperQuestionId: string | null, imagePng: string | null): Promise<{ snapshot_id: string; page: number }> => {
      if (!sessionId) throw new ApiError(0, "bad_request", "The paper is still opening.");
      const ok = await flush();
      if (!ok) throw new ApiError(0, "conflict", "Your marks could not be saved first. Check the message above.");
      return unwrap(
        api.POST("/api/v1/papers/sessions/{session_id}/snapshots", {
          params: { path: { session_id: sessionId } },
          body: { student_id: studentId, page, paper_question_id: paperQuestionId, image_png_base64: imagePng },
        }),
      );
    },
    [sessionId, studentId, flush],
  );

  return {
    pages,
    status,
    loadError,
    pageInk: (page: number) => pages[page] ?? EMPTY_PAGE,
    update,
    setPageHeight: (page: number, height: number) => {
      heights.current[page] = height;
    },
    reload: () => {
      setStatus({ kind: "loading" });
      return load();
    },
    submitSnapshot,
  };
}

export type PaperInkController = ReturnType<typeof usePaperInk>;
