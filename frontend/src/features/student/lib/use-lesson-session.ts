"use client";

/**
 * Client side of the instructor endpoints (`/api/v1/instructor/*`).
 *
 * P01 only wires the UI to the real contract. The conversation itself — the LLM, context
 * handling and whiteboard actions — is delivered by P02 on the backend. Until then the
 * backend answers `501 not_implemented` (or `503 ai_not_configured` once implemented but
 * without keys), and the panel shows that honestly instead of inventing replies.
 */
import { useState } from "react";

import { api, ApiError, unwrap } from "@/lib/api/client";
import type { ChatMessage, LessonContext, LessonSession } from "@/lib/api/types";

import { toApiError } from "./use-api-query";

export type SessionState =
  | { status: "idle" }
  | { status: "starting" }
  | { status: "active"; session: LessonSession }
  | { status: "failed"; error: ApiError };

export function useLessonSession(studentId: string, context: LessonContext) {
  const [state, setState] = useState<SessionState>({ status: "idle" });
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<ApiError | null>(null);

  async function start() {
    setState({ status: "starting" });
    setSendError(null);
    try {
      const session = await unwrap(
        api.POST("/api/v1/instructor/sessions", { body: { student_id: studentId, context } }),
      );
      setMessages(session.messages ?? []);
      setState({ status: "active", session });
    } catch (err) {
      setState({ status: "failed", error: toApiError(err) });
    }
  }

  /** Sends a typed message. Returns false if it was not delivered (the draft should be kept). */
  async function send(text: string): Promise<boolean> {
    if (state.status !== "active" || sending) return false;
    setSending(true);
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
      setSending(false);
    }
  }

  return { state, messages, sending, sendError, start, send };
}
