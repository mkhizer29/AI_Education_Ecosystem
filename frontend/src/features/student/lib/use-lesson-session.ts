"use client";

/**
 * Client side of the instructor endpoints (`/api/v1/instructor/*`, implemented in P02).
 *
 * The session ID is remembered per student + topic + lesson in localStorage, so a refresh
 * reopens the same conversation from the server (`GET /instructor/sessions/{id}`). The server
 * is the source of truth for the messages; storage only holds the ID. Errors such as
 * `503 ai_not_configured` are surfaced as-is — no replies are ever invented on the client.
 */
import { useEffect, useRef, useState } from "react";

import { api, ApiError, unwrap } from "@/lib/api/client";
import type {
  BoardReference,
  ChatMessage,
  LessonContext,
  LessonSession,
  StudentMessageRequest,
  TutorPreferences,
} from "@/lib/api/types";

import { toApiError } from "./use-api-query";

export type InputMode = NonNullable<StudentMessageRequest["input_mode"]>;

export type SessionState =
  | { status: "idle" }
  | { status: "restoring" }
  | { status: "starting" }
  | { status: "active"; session: LessonSession }
  | { status: "failed"; error: ApiError };

function storageKey(studentId: string, context: LessonContext) {
  const base = `aiee.instructor-session:${studentId}:${context.topic_id}:${context.lesson_id ?? "-"}`;
  // A conversation about a practice question is kept apart from the plain lesson chat.
  return context.question_id ? `${base}:${context.question_id}` : base;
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

export function useLessonSession(
  studentId: string,
  context: LessonContext,
  /** A saved session to reopen instead of the one this browser remembers (FYP-27 resume). */
  resumeSessionId: string | null = null,
) {
  const key = storageKey(studentId, context);
  const [state, setState] = useState<SessionState>({ status: "idle" });
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [pendingText, setPendingText] = useState<string | null>(null);
  // What last changed the messages: a restored history (show all of it) or a new reply.
  const [lastUpdate, setLastUpdate] = useState<"none" | "restored" | "reply">("none");
  const [sendError, setSendError] = useState<ApiError | null>(null);
  // Synchronous guard: state updates are async, so two quick calls could both pass a state check.
  const inFlight = useRef(false);

  // Reopen a remembered session after a refresh. The panel is re-mounted per topic/lesson.
  useEffect(() => {
    const sessionId = resumeSessionId ?? readStored(key);
    if (!sessionId) return;
    let cancelled = false;
    const restore = async () => {
      setState({ status: "restoring" });
      try {
        const session = await unwrap(
          api.GET("/api/v1/instructor/sessions/{session_id}", {
            // The server only returns it to its own student.
            params: { path: { session_id: sessionId }, query: { student_id: studentId } },
          }),
        );
        if (cancelled) return;
        const sameLesson =
          session.context.topic_id === context.topic_id && (session.context.lesson_id ?? null) === (context.lesson_id ?? null);
        if (session.student_id !== studentId || session.status !== "active" || !sameLesson) {
          if (!resumeSessionId) writeStored(key, null);
          setState({ status: "idle" });
          return;
        }
        if (resumeSessionId) writeStored(key, resumeSessionId); // a refresh keeps it
        setMessages(session.messages ?? []);
        setLastUpdate("restored");
        setState({ status: "active", session });
      } catch (err) {
        if (cancelled) return;
        const error = toApiError(err);
        if (error.code === "not_found" && !resumeSessionId) writeStored(key, null);
        // Fall back to a fresh start; a network error shows up again on "Start lesson".
        setState({ status: "idle" });
      }
    };
    void restore();
    return () => {
      cancelled = true;
    };
    // `context` is fixed per key (the classroom is re-mounted per lesson).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, studentId, resumeSessionId]);

  async function start(preferences?: Partial<TutorPreferences> | null) {
    setState({ status: "starting" });
    setSendError(null);
    try {
      const session = await unwrap(
        api.POST("/api/v1/instructor/sessions", {
          body: { student_id: studentId, context, ...(preferences ? { preferences } : {}) },
        }),
      );
      writeStored(key, session.session_id);
      setMessages(session.messages ?? []);
      // Adaptive sessions open with the tutor's first turn: treat it like a fresh reply.
      if ((session.messages ?? []).length > 0) setLastUpdate("reply");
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

  /**
   * Sends a message typed (`"text"`) or spoken and transcribed (`"voice"`) through the same
   * P02 endpoint. Returns the instructor's reply, or null if it was not delivered (keep the
   * draft). A second call while one is in flight is ignored, so nothing is sent twice.
   */
  async function send(
    text: string,
    inputMode: InputMode = "text",
    /** Set when the text was submitted through this question's answer widget. */
    questionId?: string | null,
    /** Set when the student cut in while the tutor was presenting this turn (FYP-21). */
    interruption?: { message_id: string; beat: number } | null,
    /** The board item the student marked to ask about (FYP-25). */
    boardRef?: BoardReference | null,
  ): Promise<ChatMessage | null> {
    if (state.status !== "active" || inFlight.current) return null;
    // When the student acted, by this device's clock (kept with the action on the server).
    const clientAt = new Date().toISOString();
    inFlight.current = true;
    setPendingText(text);
    setSendError(null);
    try {
      const reply = await unwrap(
        api.POST("/api/v1/instructor/sessions/{session_id}/messages", {
          params: { path: { session_id: state.session.session_id } },
          body: {
            student_id: studentId,
            text,
            input_mode: inputMode,
            ...(questionId ? { question_id: questionId } : {}),
            ...(interruption ? { interruption } : {}),
            ...(boardRef ? { board_ref: boardRef } : {}),
            client_at: clientAt,
          },
        }),
      );
      setMessages((prev) => [...prev, reply.student_message, reply.instructor_message]);
      setLastUpdate("reply");
      return reply.instructor_message;
    } catch (err) {
      const error = toApiError(err);
      setSendError(error);
      if (error.details?.reason === "stale_question") await resync(state.session.session_id);
      return null;
    } finally {
      inFlight.current = false;
      setPendingText(null);
    }
  }

  /** Another tab moved the lesson on: show where it really is. */
  async function resync(sessionId: string) {
    try {
      const session = await unwrap(
        api.GET("/api/v1/instructor/sessions/{session_id}", { params: { path: { session_id: sessionId } } }),
      );
      setMessages(session.messages ?? []);
      setLastUpdate("restored");
      setState({ status: "active", session });
    } catch {
      // Keep what is shown; the next message will try again.
    }
  }

  return {
    lastUpdate,
    state,
    messages,
    pendingText,
    sending: pendingText !== null,
    sendError,
    start,
    send,
    reset,
    clearSendError: () => setSendError(null),
  };
}
