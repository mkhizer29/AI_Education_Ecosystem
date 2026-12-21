"use client";

import { useCallback, useSyncExternalStore } from "react";

import type { ApiProblem } from "../lib/api-problem";

/** `A` is the answer contract of the conversation (`TeacherAnswer` or `LibraryAnswer`). */
export type ChatMessage<A> =
  | { id: string; role: "teacher"; text: string }
  | { id: string; role: "assistant"; answer: A }
  | { id: string; role: "error"; problem: ApiProblem; question: string };

/**
 * Virtual TA conversation shown in the browser, one per recording or library scope.
 *
 * Kept in sessionStorage (this tab only) so opening a cited transcript line and coming back keeps
 * the conversation, and the Virtual TA page and the Lesson Analysis tab show the same one. It is
 * display history only: the backend answers every question on its own. Storage failures (private
 * mode, blocked storage) fall back to memory for this page.
 */
const PREFIX = "teacher.ta.history.";
const MAX_MESSAGES = 60;
const EMPTY: ChatMessage<unknown>[] = [];
const memory = new Map<string, ChatMessage<unknown>[]>();
const listeners = new Set<() => void>();

function read(key: string): ChatMessage<unknown>[] {
  const cached = memory.get(key);
  if (cached) return cached;
  let value = EMPTY;
  try {
    const raw = window.sessionStorage.getItem(PREFIX + key);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (Array.isArray(parsed)) value = parsed as ChatMessage<unknown>[];
  } catch {
    // unavailable or corrupt storage: start empty
  }
  memory.set(key, value);
  return value;
}

function write(key: string, messages: ChatMessage<unknown>[]): void {
  const kept = messages.slice(-MAX_MESSAGES);
  memory.set(key, kept);
  try {
    window.sessionStorage.setItem(PREFIX + key, JSON.stringify(kept));
  } catch {
    // keep the in-memory copy only
  }
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useChatHistory<A>(key: string) {
  const messages = useSyncExternalStore(
    subscribe,
    () => read(key) as ChatMessage<A>[],
    () => EMPTY as ChatMessage<A>[],
  );
  const update = useCallback(
    (change: (current: ChatMessage<A>[]) => ChatMessage<A>[]) =>
      write(key, change(read(key) as ChatMessage<A>[])),
    [key],
  );
  return [messages, update] as const;
}

/** Unique enough for React keys across remounts. */
export function messageId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
