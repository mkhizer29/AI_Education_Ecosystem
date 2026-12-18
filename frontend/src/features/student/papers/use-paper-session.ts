"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

import { api, ApiError, unwrap } from "@/lib/api/client";
import type { Paper, PaperSession } from "@/lib/api/types";

export type PaperMode = PaperSession["mode"];
export type SessionSettings = { hints_allowed: boolean; instant_feedback: boolean };

import { toApiError } from "../lib/use-api-query";
import {
  changedAnswers,
  clampPage,
  draftsFromAnswers,
  type Drafts,
  type SaveStatus,
} from "./paper-state";

const AUTOSAVE_MS = 1500;

type Load =
  | { status: "loading" }
  | { status: "error"; error: ApiError }
  | { status: "ready"; paper: Paper };

/**
 * Loads a paper and the student's session on it (starting one, or resuming the saved one), then
 * keeps page, zoom and answers saved: automatically a moment after each change, immediately on
 * "Save page", and when the tab is hidden. Saves carry the session `version`; if another tab saved
 * first the server answers 409 and the workspace offers to load the latest copy instead of
 * overwriting it.
 *
 * E05: `mode` picks guided practice or a timed exam; each mode resumes its own unfinished
 * attempt. Once an attempt is submitted (by the student, or when an exam's time runs out) it is
 * read-only and `restart` starts the next attempt.
 */
export function usePaperSession(
  paperId: string,
  studentId: string,
  mode: PaperMode = "guided",
  assignmentId: string | null = null,
) {
  const [load, setLoad] = useState<Load>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  // Set by `restart`: an unfinished attempt is resumed either way, so it can stay set.
  const [wantNew, setWantNew] = useState(false);
  const [session, setSession] = useState<PaperSession | null>(null);
  const [page, setPageState] = useState(1);
  const [zoom, setZoom] = useState(100);
  const [drafts, setDrafts] = useState<Drafts>({});
  const [status, setStatus] = useState<SaveStatus>({ kind: "saved", at: null });

  // Latest values for the save routine, which runs from timers and event listeners.
  const latest = useRef({ session, page, zoom, drafts, saving: false, conflict: false });
  useLayoutEffect(() => {
    Object.assign(latest.current, { session, page, zoom, drafts });
  }, [session, page, zoom, drafts]);

  const adopt = useCallback((next: PaperSession) => {
    setSession(next);
    setPageState(next.current_page);
    setZoom(next.zoom);
    setDrafts(draftsFromAnswers(next.answers));
    setStatus({ kind: "saved", at: next.updated_at });
    latest.current.conflict = false;
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const paper = await unwrap(
          api.GET("/api/v1/papers/{paper_id}", { params: { path: { paper_id: paperId } } }),
        );
        const started = await unwrap(
          api.POST("/api/v1/papers/{paper_id}/sessions", {
            params: { path: { paper_id: paperId } },
            // After "Start a new attempt", ask for the next attempt; otherwise reopen the latest.
            // E07: with an assignment, the teacher's mode and settings apply.
            body: {
              student_id: studentId,
              mode,
              new_attempt: wantNew,
              ...(assignmentId ? { assignment_id: assignmentId } : {}),
            },
          }),
        );
        if (cancelled) return;
        adopt(started);
        setLoad({ status: "ready", paper });
      } catch (err) {
        if (!cancelled) setLoad({ status: "error", error: toApiError(err) });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [paperId, studentId, mode, assignmentId, attempt, wantNew, adopt]);

  const refresh = useCallback(
    async (base: PaperSession) => {
      try {
        const fresh = await unwrap(
          api.GET("/api/v1/papers/sessions/{session_id}", {
            params: { path: { session_id: base.session_id }, query: { student_id: base.student_id } },
          }),
        );
        adopt(fresh);
      } catch (err) {
        setStatus({ kind: "error", message: toApiError(err).message });
      }
    },
    [adopt],
  );

  const save = useCallback(
    async (savePage?: number) => {
      const current = latest.current;
      const base = current.session;
      if (!base || current.saving || current.conflict || base.status !== "in_progress") return;
      const answers = changedAnswers(current.drafts, draftsFromAnswers(base.answers));
      const unchanged =
        answers.length === 0 &&
        current.page === base.current_page &&
        current.zoom === base.zoom &&
        (savePage === undefined || base.saved_pages.includes(savePage));
      if (unchanged) {
        setStatus({ kind: "saved", at: base.updated_at });
        return;
      }
      current.saving = true;
      setStatus({ kind: "saving" });
      try {
        const next = await unwrap(
          api.PUT("/api/v1/papers/sessions/{session_id}", {
            params: { path: { session_id: base.session_id } },
            body: {
              student_id: base.student_id,
              version: base.version,
              current_page: current.page,
              zoom: current.zoom,
              answers,
              save_page: savePage ?? null,
            },
          }),
        );
        setSession(next);
        latest.current.session = next;
        // Typing may have continued during the request: compare again before calling it saved.
        const pending = changedAnswers(latest.current.drafts, draftsFromAnswers(next.answers));
        const moved = latest.current.page !== next.current_page || latest.current.zoom !== next.zoom;
        setStatus(pending.length || moved ? { kind: "unsaved" } : { kind: "saved", at: next.updated_at });
      } catch (err) {
        const error = toApiError(err);
        if (error.status === 409 && error.details?.reason === "stale_version") {
          latest.current.conflict = true;
          setStatus({ kind: "conflict" });
        } else if (error.status === 409 && error.details?.reason === "submitted") {
          // Time ran out (or another tab handed it in): show the submitted attempt.
          void refresh(base);
        } else {
          setStatus({ kind: "error", message: error.message });
        }
      } finally {
        latest.current.saving = false;
      }
    },
    [refresh],
  );

  // Autosave shortly after the last change.
  useEffect(() => {
    if (!session || status.kind !== "unsaved") return;
    const timer = window.setTimeout(() => void save(), AUTOSAVE_MS);
    return () => window.clearTimeout(timer);
  }, [session, status, page, zoom, drafts, save]);

  // Leaving the tab (or closing it) saves straight away.
  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === "hidden") void save();
    };
    document.addEventListener("visibilitychange", onHide);
    return () => document.removeEventListener("visibilitychange", onHide);
  }, [save]);

  const markUnsaved = () => {
    if (!latest.current.conflict) setStatus({ kind: "unsaved" });
  };

  const pageCount = load.status === "ready" ? load.paper.page_count : 1;

  return {
    load,
    session,
    page,
    zoom,
    drafts,
    status,
    retryLoad: () => {
      setLoad({ status: "loading" });
      setAttempt((n) => n + 1);
    },
    setPage: (next: number) => {
      const clamped = clampPage(next, pageCount);
      if (clamped === latest.current.page) return;
      setPageState(clamped);
      markUnsaved();
    },
    setZoom: (next: number) => {
      setZoom(next);
      markUnsaved();
    },
    setAnswer: (paperQuestionId: string, text: string) => {
      setDrafts((prev) => ({ ...prev, [paperQuestionId]: text }));
      markUnsaved();
    },
    savePage: () => save(latest.current.page),
    saveNow: () => save(),
    /** After a conflict: load what the other tab saved (this tab's unsaved edits are dropped). */
    reloadLatest: async () => {
      const base = latest.current.session;
      if (base) await refresh(base);
    },
    readOnly: session !== null && session.status !== "in_progress",
    /** Save what's typed, then hand the attempt in. */
    submit: async () => {
      await save();
      const base = latest.current.session;
      if (!base || base.status !== "in_progress") return;
      try {
        adopt(
          await unwrap(
            api.POST("/api/v1/papers/sessions/{session_id}/submit", {
              params: { path: { session_id: base.session_id } },
              body: { student_id: base.student_id },
            }),
          ),
        );
      } catch (err) {
        setStatus({ kind: "error", message: toApiError(err).message });
      }
    },
    /** Guided practice: turn hints or instant feedback on or off. */
    updateSettings: async (settings: SessionSettings) => {
      const base = latest.current.session;
      if (!base) return;
      try {
        const next = await unwrap(
          api.PUT("/api/v1/papers/sessions/{session_id}/settings", {
            params: { path: { session_id: base.session_id } },
            body: { student_id: base.student_id, settings },
          }),
        );
        setSession(next);
        latest.current.session = next;
      } catch (err) {
        setStatus({ kind: "error", message: toApiError(err).message });
      }
    },
    /** After submitting: start the next attempt in the same mode. */
    restart: () => {
      setLoad({ status: "loading" });
      setWantNew(true);
      setAttempt((n) => n + 1);
    },
  };
}

export type PaperSessionController = ReturnType<typeof usePaperSession>;
