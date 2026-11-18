"use client";

/**
 * Client side of the instructor endpoints (`/api/v1/instructor/*`, implemented in P02).
 *
 * The session ID is remembered per student + topic + lesson in localStorage, so a refresh
 * reopens the same conversation from the server (`GET /instructor/sessions/{id}`). The server
 * is the source of truth for the messages; storage only holds the ID. Errors such as
 * `503 ai_not_configured` are surfaced as-is — no replies are ever invented on the client.
 */
import { useEffect, useState } from "react";

import { api, ApiError, unwrap } from "@/lib/api/client";
import type { ChatMessage, LessonContext, LessonSession } from "@/lib/api/types";

import { toApiError } from "./use-api-query";

export type SessionState =
  | { status: "idle" }
  | { status: "restoring" }
  | { status: "starting" }
  | { status: "active"; session: LessonSession }
  | { status: "failed"; error: ApiError };

function storageKey(studentId: string, context: LessonContext) {
  return `aiee.instructor-session:${studentId}:${context.topic_id}:${context.lesson_id ?? "-"}`;
}

function readStored(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writeStored(key: string, value: string | null) {
  try {
    if (value) window.localStorage.setItem(key, value);
    else window.localStorage.removeItem(key);
  } catch {
    // Storage unavailable (private mode, blocked): the session still works for this page.
  }
}

export function useLessonSession(studentId: string, context: LessonContext) {
  const key = storageKey(studentId, context);
  const [state, setState] = useState<SessionState>({ status: "idle" });
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [pendingText, setPendingText] = useState<string | null>(null);
  const [sendError, setSendError] = useState<ApiError | null>(null);

  // Reopen a remembered session after a refresh. The panel is re-mounted per topic/lesson.
  useEffect(() => {
    const sessionId = readStored(key);
    if (!sessionId) return;
    let cancelled = false;
    const restore = async () => {
      setState({ status: "restoring" });
      try {
        const session = await unwrap(
          api.GET("/api/v1/instructor/sessions/{session_id}", {
            params: { path: { session_id: sessionId } },
          }),
        );
        if (cancelled) return;
        if (session.student_id !== studentId || session.status !== "active") {
          writeStored(key, null);
          setState({ status: "idle" });
          return;
        }
        setMessages(session.messages ?? []);
        setState({ status: "active", session });
      } catch (err) {
        if (cancelled) return;
        const error = toApiError(err);
        if (error.code === "not_found") writeStored(key, null);
        // Fall back to a fresh start; a network error shows up again on "Start lesson".
        setState({ status: "idle" });
      }
    };
    void restore();
    return () => {
      cancelled = true;
    };
  }, [key, studentId]);

  async function start() {
    setState({ status: "starting" });
    setSendError(null);
    try {
      const session = await unwrap(
        api.POST("/api/v1/instructor/sessions", { body: { student_id: studentId, context } }),
      );
      writeStored(key, session.session_id);
      setMessages(session.messages ?? []);
      setState({ status: "active", session });
    } catch (err) {
      setState({ status: "failed", error: toApiError(err) });
    }
  }

  /** Forget the current conversation and return to the start screen (history stays stored). */
  function reset() {
    writeStored(key, null);
    setMessages([]);
    setSendError(null);
    setPendingText(null);
    setState({ status: "idle" });
  }

  /** Sends a typed message. Returns false if it was not delivered (the draft should be kept). */
  async function send(text: string): Promise<boolean> {
    if (state.status !== "active" || pendingText !== null) return false;
    setPendingText(text);
    setSendError(null);
    try {
      const reply = await unwrap(
        api.POST("/api/v1/instructor/sessions/{session_id}/messages", {
          params: { path: { session_id: state.session.session_id } },
          body: { student_id: studentId, text, input_mode: "text" },
        }),
      );
      setMessages((prev) => [...prev, reply.student_message, reply.instructor_message]);
      return true;
    } catch (err) {
      setSendError(toApiError(err));
      return false;
    } finally {
      setPendingText(null);
    }
  }

  return {
    state,
    messages,
    pendingText,
    sending: pendingText !== null,
    sendError,
    start,
    send,
    reset,
  };
}
