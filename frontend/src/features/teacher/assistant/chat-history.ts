"use client";

import { useCallback, useSyncExternalStore } from "react";

import type { TeacherAnswer } from "@/lib/api/types";
import type { ApiProblem } from "../lib/api-problem";

export type ChatMessage =
  | { id: string; role: "teacher"; text: string }
  | { id: string; role: "assistant"; answer: TeacherAnswer }
  | { id: string; role: "error"; problem: ApiProblem; question: string };

/**
 * Virtual TA conversation shown in the browser, one per recording.
 *
 * Kept in sessionStorage (this tab only) so opening a cited transcript line and coming back keeps
 * the conversation, and the Virtual TA page and the Lesson Analysis tab show the same one. It is
 * display history only: the backend answers every question on its own. Storage failures (private
 * mode, blocked storage) fall back to memory for this page.
 */
const PREFIX = "teacher.ta.history.";
const MAX_MESSAGES = 60;
const EMPTY: ChatMessage[] = [];
const memory = new Map<string, ChatMessage[]>();
const listeners = new Set<() => void>();

function read(recordingId: string): ChatMessage[] {
  const cached = memory.get(recordingId);
  if (cached) return cached;
  let value = EMPTY;
  try {
    const raw = window.sessionStorage.getItem(PREFIX + recordingId);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (Array.isArray(parsed)) value = parsed as ChatMessage[];
  } catch {
    // unavailable or corrupt storage: start empty
  }
  memory.set(recordingId, value);
  return value;
}

function write(recordingId: string, messages: ChatMessage[]): void {
  const kept = messages.slice(-MAX_MESSAGES);
  memory.set(recordingId, kept);
  try {
    window.sessionStorage.setItem(PREFIX + recordingId, JSON.stringify(kept));
  } catch {
    // keep the in-memory copy only
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useChatHistory(recordingId: string) {
  const messages = useSyncExternalStore(
    subscribe,
    () => read(recordingId),
    () => EMPTY,
  );
  const update = useCallback(
    (change: (current: ChatMessage[]) => ChatMessage[]) => write(recordingId, change(read(recordingId))),
    [recordingId],
  );
  return [messages, update] as const;
}

/** Unique enough for React keys across remounts. */
export function messageId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
