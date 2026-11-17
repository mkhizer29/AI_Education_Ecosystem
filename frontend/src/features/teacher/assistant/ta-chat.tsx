"use client";

import { CircleAlert, SendHorizontal, Sparkles } from "lucide-react";
import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from "react";

import type { EvidenceRef, TeacherAnswer } from "@/lib/api/types";
import { ApiNotice } from "../components/api-notice";
import { Avatar } from "../components/avatar";
import { Button } from "../components/button";
import { EvidenceChip } from "../components/evidence-chip";
import { type ApiProblem, toProblem } from "../lib/api-problem";
import { askRecordingQuestion } from "../lib/teacher-api";
import { useTeacherWorkspace } from "../lib/teacher-context";

type Message =
  | { id: string; role: "teacher"; text: string }
  | { id: string; role: "assistant"; answer: TeacherAnswer }
  | { id: string; role: "error"; problem: ApiProblem };

const SUGGESTIONS = [
  "What did I cover in this lesson?",
  "Did I check students' understanding?",
  "Which worked examples did I use?",
  "Did I explain how to scale an equation before eliminating?",
];

const MAX_LENGTH = 2000;

/**
 * Virtual TA conversation about one recording (P09 contract: TeacherQuestionRequest → TeacherAnswer).
 * Every reply comes from the backend; errors (e.g. 501 until P09 ships) are shown, never replaced
 * with invented answers.
 */
export function TAChat({
  recordingId,
  recordingTitle,
  onJump,
}: {
  recordingId: string;
  recordingTitle: string;
  onJump?: (evidence: EvidenceRef) => void;
}) {
  const { teacherId, teacher } = useTeacherWorkspace();
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const counter = useRef(0);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (messages.length === 0 && !pending) return; // don't scroll the page on first render
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [messages, pending]);

  async function ask(question: string) {
    const text = question.trim();
    if (!text || pending) return;
    counter.current += 1;
    const id = `m${counter.current}`;
    setMessages((m) => [...m, { id: `${id}-q`, role: "teacher", text }]);
    setDraft("");
    setPending(true);
    try {
      const answer = await askRecordingQuestion(recordingId, { teacher_id: teacherId, question: text });
      setMessages((m) => [...m, { id: `${id}-a`, role: "assistant", answer }]);
    } catch (error) {
      setMessages((m) => [...m, { id: `${id}-e`, role: "error", problem: toProblem(error) }]);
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
        {messages.length === 0 ? (
          <div className="flex flex-col items-center px-2 py-8 text-center">
            <span className="grid size-16 place-items-center rounded-3xl bg-gradient-to-br from-lilac-400 to-lilac-700 text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.45),0_18px_36px_-16px_rgb(114_87_168/0.9)] motion-safe:animate-float">
              <Sparkles className="size-7" aria-hidden />
            </span>
            <p className="mt-5 font-display text-xl font-medium text-ink">Ask about this lesson</p>
            <p className="mt-1 max-w-md text-sm text-ink-muted">
              Answers are grounded in the transcript of “{recordingTitle}”, with timestamps — and the assistant says so
              when the recording doesn’t contain the answer.
            </p>
            <div className="mt-6 flex max-w-xl flex-wrap justify-center gap-2">
              {SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => void ask(s)}
                  disabled={pending}
                  className="rounded-full border border-lilac-200 bg-white px-3.5 py-2 text-[13px] text-lilac-700 transition hover:border-lilac-300 hover:bg-lilac-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lilac-500 disabled:opacity-50"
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
                  <p className="max-w-[80%] rounded-[22px] rounded-br-md bg-lilac-600 px-4 py-3 text-[15px] leading-relaxed text-white shadow-[0_10px_24px_-14px_rgb(114_87_168/0.9)]">
                    {m.text}
                  </p>
                  {teacher && <Avatar name={teacher.display_name} seed={teacher.user_id} size="sm" />}
                </div>
              );
            }
            if (m.role === "error") {
              return (
                <div key={m.id} className="flex gap-3">
                  <span className="grid size-7 shrink-0 place-items-center rounded-full bg-lilac-100 text-lilac-600">
                    <Sparkles className="size-3.5" aria-hidden />
                  </span>
                  <div className="max-w-[85%] flex-1">
                    <ApiNotice problem={m.problem} subject="The Virtual TA" compact />
                  </div>
                </div>
              );
            }
            const { answer } = m;
            return (
              <div key={m.id} className="flex gap-3">
                <span className="grid size-7 shrink-0 place-items-center rounded-full bg-gradient-to-br from-lilac-400 to-lilac-600 text-white">
                  <Sparkles className="size-3.5" aria-hidden />
                </span>
                <div className="max-w-[85%] rounded-[22px] rounded-tl-md border border-lilac-100 bg-white px-4 py-3 shadow-soft">
                  {!answer.answerable && (
                    <p className="mb-2 inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800">
                      <CircleAlert className="size-3.5" aria-hidden />
                      Not found in this recording
                    </p>
                  )}
                  <p className="text-[15px] leading-relaxed whitespace-pre-line text-ink">{answer.answer}</p>
                  {answer.evidence.length > 0 && (
                    <div className="mt-3 border-t border-lilac-100 pt-3">
                      <p className="text-[11px] font-semibold tracking-wide text-ink-soft uppercase">Sources</p>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {answer.evidence.map((e) => (
                          <EvidenceChip key={`${e.segment_id}-${e.start_ms}`} evidence={e} onJump={onJump} />
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}
        {pending && (
          <div className="flex gap-3" role="status">
            <span className="grid size-7 shrink-0 place-items-center rounded-full bg-lilac-100 text-lilac-600">
              <Sparkles className="size-3.5" aria-hidden />
            </span>
            <span className="inline-flex items-center gap-1 rounded-[22px] rounded-tl-md bg-lilac-50 px-4 py-3">
              <span className="sr-only">The Virtual TA is answering…</span>
              {[0, 150, 300].map((delay) => (
                <span
                  key={delay}
                  aria-hidden
                  className="size-2 rounded-full bg-lilac-400 motion-safe:animate-bounce"
                  style={{ animationDelay: `${delay}ms` }}
                />
              ))}
            </span>
          </div>
        )}
        <div ref={endRef} />
      </div>

      <form onSubmit={onSubmit} className="mt-2">
        <div className="flex items-end gap-2 rounded-[24px] border border-lilac-200 bg-white p-2 shadow-soft focus-within:border-lilac-400 focus-within:ring-4 focus-within:ring-lilac-200/60">
          <label htmlFor={`ta-input-${recordingId}`} className="sr-only">
            Ask the Virtual TA about this lesson
          </label>
          <textarea
            id={`ta-input-${recordingId}`}
            ref={inputRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value.slice(0, MAX_LENGTH))}
            onKeyDown={onKeyDown}
            rows={1}
            placeholder="Ask about what you taught…"
            className="max-h-40 min-h-11 flex-1 resize-none bg-transparent px-3 py-2.5 text-[15px] text-ink placeholder:text-ink-soft focus:outline-none"
          />
          <Button
            type="submit"
            size="icon"
            disabled={!draft.trim()}
            loading={pending}
            aria-label="Send question"
            icon={pending ? undefined : <SendHorizontal className="size-4" aria-hidden />}
          />
        </div>
        <p className="mt-2 flex justify-between px-2 text-xs text-ink-muted">
          <span>Enter to send · Shift + Enter for a new line</span>
          {draft.length > MAX_LENGTH * 0.8 && (
            <span>
              {draft.length}/{MAX_LENGTH}
            </span>
          )}
        </p>
      </form>
    </div>
  );
}
