"use client";

import { Info, SendHorizontal, Sparkles } from "lucide-react";
import { type FormEvent, type KeyboardEvent, type ReactNode, useEffect, useRef, useState } from "react";

import { ApiNotice } from "../components/api-notice";
import { Avatar } from "../components/avatar";
import { Button } from "../components/button";
import { toProblem } from "../lib/api-problem";
import { useTeacherWorkspace } from "../lib/teacher-context";
import { messageId, useChatHistory } from "./chat-history";
import { isSendable, MAX_QUESTION_LENGTH } from "./ta-state";

/**
 * Virtual TA conversation, shared by the one-lesson chat (P09) and the whole-library chat (T02).
 *
 * Every reply comes from the backend, which answers each question on its own (it does not see
 * earlier messages); the history is only shown here. Errors are shown, never replaced with
 * invented answers.
 */
export function ChatFrame<A>({
  historyKey,
  inputId,
  inputLabel,
  placeholder,
  thinkingLabel,
  footnote,
  ready,
  notReady,
  intro,
  suggestions,
  send,
  renderAnswer,
}: {
  /** Conversation identity: never shows another lesson's or scope's messages. */
  historyKey: string;
  inputId: string;
  inputLabel: string;
  placeholder: string;
  thinkingLabel: string;
  footnote: string;
  ready: boolean;
  notReady?: ReactNode;
  intro: { title: string; text: ReactNode };
  suggestions: readonly string[];
  send: (question: string) => Promise<A>;
  renderAnswer: (answer: A) => ReactNode;
}) {
  const { teacher } = useTeacherWorkspace();
  const [messages, setMessages] = useChatHistory<A>(historyKey);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (messages.length === 0 && !pending) return; // don't scroll the page on first render
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [messages, pending]);

  async function ask(question: string) {
    const text = question.trim();
    if (!isSendable(text, pending) || !ready) return;
    const id = messageId();
    setMessages((m) => [...m, { id: `${id}-q`, role: "teacher", text }]);
    setDraft("");
    setPending(true);
    try {
      const answer = await send(text);
      setMessages((m) => [...m, { id: `${id}-a`, role: "assistant", answer }]);
    } catch (error) {
      setMessages((m) => [...m, { id: `${id}-e`, role: "error", problem: toProblem(error), question: text }]);
    } finally {
      setPending(false);
      inputRef.current?.focus();
    }
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault();
    void ask(draft);
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      void ask(draft);
    }
  }

  return (
    <div className="flex min-h-[460px] flex-col">
      <div className="flex-1 space-y-5 overflow-y-auto pb-4" aria-live="polite">
        {!ready ? (
          notReady
        ) : messages.length === 0 ? (
          <div className="flex flex-col items-center px-2 py-8 text-center">
            <span className="grid size-16 place-items-center rounded-3xl bg-brand-900 text-sun-300 shadow-[inset_0_1px_0_rgb(255_255_255/0.45),0_18px_36px_-16px_rgb(106_63_238/0.55)] motion-safe:animate-float">
              <Sparkles className="size-7" aria-hidden />
            </span>
            <p className="mt-5 font-display text-xl font-medium text-ink">{intro.title}</p>
            <p className="mt-1 max-w-md text-sm text-ink-muted">{intro.text}</p>
            <div className="mt-6 flex max-w-xl flex-wrap justify-center gap-2">
              {suggestions.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => void ask(s)}
                  disabled={pending}
                  className="rounded-full border border-brand-200 bg-white px-3.5 py-2 text-[13px] text-brand-700 transition hover:border-brand-300 hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 disabled:opacity-50"
                >
                  {s}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((m) => {
            if (m.role === "teacher") {
              return (
                <div key={m.id} className="flex justify-end gap-3">
                  <p
                    dir="auto"
                    className="max-w-[80%] rounded-[22px] rounded-br-md bg-brand-gradient shadow-glow px-4 py-3 text-[15px] leading-relaxed break-words text-white"
                  >
                    {m.text}
                  </p>
                  {teacher && <Avatar name={teacher.display_name} seed={teacher.user_id} size="sm" />}
                </div>
              );
            }
            if (m.role === "error") {
              return (
                <div key={m.id} className="flex gap-3" data-testid="ta-error">
                  <span className="grid size-7 shrink-0 place-items-center rounded-full bg-brand-100 text-brand-600">
                    <Sparkles className="size-3.5" aria-hidden />
                  </span>
                  <div className="max-w-[85%] min-w-0 flex-1">
                    <ApiNotice
                      problem={m.problem}
                      subject="The Virtual TA"
                      compact
                      onRetry={pending || !ready ? undefined : () => void ask(m.question)}
                    />
                  </div>
                </div>
              );
            }
            return (
              <div key={m.id} className="flex gap-3" data-testid="ta-answer">
                <span className="grid size-7 shrink-0 place-items-center rounded-full bg-brand-900 text-sun-300">
                  <Sparkles className="size-3.5" aria-hidden />
                </span>
                <div className="max-w-[85%] min-w-0 rounded-[22px] rounded-tl-md border border-brand-100 bg-white px-4 py-3 shadow-soft">
                  {renderAnswer(m.answer)}
                </div>
              </div>
            );
          })
        )}
        {pending && (
          <div className="flex gap-3" role="status">
            <span className="grid size-7 shrink-0 place-items-center rounded-full bg-brand-100 text-brand-600">
              <Sparkles className="size-3.5" aria-hidden />
            </span>
            <span className="inline-flex items-center gap-1 rounded-[22px] rounded-tl-md bg-brand-50 px-4 py-3">
              <span className="sr-only">{thinkingLabel}</span>
              {[0, 150, 300].map((delay) => (
                <span
                  key={delay}
                  aria-hidden
                  className="size-2 rounded-full bg-brand-400 motion-safe:animate-bounce"
                  style={{ animationDelay: `${delay}ms` }}
                />
              ))}
            </span>
          </div>
        )}
        <div ref={endRef} />
      </div>

      <form onSubmit={onSubmit} className="mt-2">
        <div
          className={`flex items-end gap-2 rounded-[24px] border border-brand-200 bg-white p-2 shadow-soft focus-within:border-brand-400 focus-within:ring-4 focus-within:ring-brand-200/60 ${
            ready ? "" : "opacity-60"
          }`}
        >
          <label htmlFor={inputId} className="sr-only">
            {inputLabel}
          </label>
          <textarea
            id={inputId}
            ref={inputRef}
            value={draft}
            dir="auto"
            disabled={!ready}
            onChange={(e) => setDraft(e.target.value.slice(0, MAX_QUESTION_LENGTH))}
            onKeyDown={onKeyDown}
            rows={1}
            placeholder={placeholder}
            className="max-h-40 min-h-11 flex-1 resize-none bg-transparent px-3 py-2.5 text-[15px] text-ink placeholder:text-ink-soft focus:outline-none disabled:cursor-not-allowed"
          />
          <Button
            type="submit"
            size="icon"
            disabled={!ready || !isSendable(draft, pending)}
            loading={pending}
            aria-label="Send question"
            icon={pending ? undefined : <SendHorizontal className="size-4" aria-hidden />}
          />
        </div>
        <p className="mt-2 flex flex-wrap justify-between gap-2 px-2 text-xs text-ink-muted">
          <span className="inline-flex items-center gap-1">
            <Info className="size-3" aria-hidden />
            {footnote}
          </span>
          {draft.length > MAX_QUESTION_LENGTH * 0.8 ? (
            <span>
              {draft.length}/{MAX_QUESTION_LENGTH}
            </span>
          ) : (
            <span className="hidden sm:inline">Enter to send · Shift + Enter for a new line</span>
          )}
        </p>
      </form>
    </div>
  );
}
