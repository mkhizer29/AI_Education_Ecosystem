"use client";

import { CircleAlert, Clock, FileText, LibraryBig, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import type { LibraryAnswer, LibrarySource } from "@/lib/api/types";
import { Button, ButtonLink } from "../components/button";
import { selectClass } from "../components/field";
import { formatRange } from "../lib/format";
import { askLibrary, getDocument, getRecording } from "../lib/teacher-api";
import { useApiQuery } from "../lib/use-api-query";
import { useLibraryNames } from "../library/document-detail";
import { locatorLabel } from "../library/library-state";
import { ChatFrame } from "./chat-frame";
import {
  coverageText,
  LIBRARY_SUGGESTIONS,
  parseScope,
  scopeKey,
  sourceHref,
  sourceKey,
  supportNote,
} from "./library-answer-state";

/** Virtual TA over every processed recording and document (T02), with optional filters. */
export function LibraryChat() {
  const { teacherId, topics, classes } = useLibraryNames();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const scope = parseScope(params);
  const { classId, topicId, itemId } = scope;
  const setParam = (name: string, value: string) => {
    const next = new URLSearchParams(params.toString());
    if (value) next.set(name, value);
    else next.delete(name);
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };

  return (
    <div>
      <div className="mb-5 space-y-4 border-b border-brand-100 pb-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs text-ink-muted">Asking about</p>
            {itemId ? (
              <ItemScope key={itemId} itemId={itemId} onClear={() => setParam("item", "")} />
            ) : (
              <p className="font-display text-lg font-medium text-ink">All my lessons and documents</p>
            )}
          </div>
          <ButtonLink href="/teacher/library" variant="secondary" size="sm" icon={<LibraryBig className="size-4" aria-hidden />}>
            Open library
          </ButtonLink>
        </div>
        {!itemId && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <select aria-label="Class" value={classId} onChange={(e) => setParam("class", e.target.value)} className={selectClass}>
              <option value="">All classes</option>
              {classes.map((c) => (
                <option key={c.class_id} value={c.class_id}>
                  {c.name}
                </option>
              ))}
            </select>
            <select aria-label="Topic" value={topicId} onChange={(e) => setParam("topic", e.target.value)} className={selectClass}>
              <option value="">All topics</option>
              {topics.map((t) => (
                <option key={t.topic_id} value={t.topic_id}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>
        )}
      </div>
      <ChatFrame<LibraryAnswer>
        key={scopeKey(scope)}
        historyKey={scopeKey(scope)}
        inputId="library-question"
        inputLabel="Ask the Virtual TA about your lessons and documents"
        placeholder="Ask in English, Roman Urdu or اردو"
        thinkingLabel="The Virtual TA is searching your material…"
        footnote="Each question is answered on its own (earlier messages aren't used)."
        ready
        intro={{
          title: itemId ? "Ask about this item" : "Ask across everything you teach",
          text: "Answers come only from your processed recordings and readable documents. Each one links to the exact time, page or slide, and says so when nothing was found.",
        }}
        suggestions={itemId ? [] : LIBRARY_SUGGESTIONS}
        send={(question) =>
          askLibrary({
            teacher_id: teacherId,
            question,
            class_id: itemId ? null : classId || null,
            topic_id: itemId ? null : topicId || null,
            item_ids: itemId ? [itemId] : [],
          })
        }
        renderAnswer={(answer) => <AnswerBody answer={answer} />}
      />
    </div>
  );
}

function ItemScope({ itemId, onClear }: { itemId: string; onClear: () => void }) {
  const { teacherId } = useLibraryNames();
  const item = useApiQuery(`ask-item:${itemId}`, async () =>
    itemId.startsWith("rec_")
      ? (await getRecording(itemId)).title
      : (await getDocument(itemId, teacherId)).title,
  );
  return (
    <p className="flex items-center gap-2">
      <span className="min-w-0 truncate font-display text-lg font-medium text-ink" data-testid="ask-item">
        {item.status === "success" ? item.data : item.status === "error" ? "This item isn't available" : "Loading…"}
      </span>
      <Button variant="ghost" size="icon" onClick={onClear} aria-label="Ask about everything instead">
        <X className="size-4" aria-hidden />
      </Button>
    </p>
  );
}

function AnswerBody({ answer }: { answer: LibraryAnswer }) {
  const note = supportNote(answer);
  return (
    <>
      {note && (
        <p
          className={`mb-2 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${
            note.tone === "warning" ? "bg-amber-50 text-amber-800" : "bg-sky-50 text-sky-800"
          }`}
        >
          <CircleAlert className="size-3.5 shrink-0" aria-hidden />
          {note.text}
        </p>
      )}
      <p dir="auto" className="text-[15px] leading-relaxed break-words whitespace-pre-line text-ink">
        {answer.answer}
      </p>
      {answer.sources.length > 0 && (
        <div className="mt-3 border-t border-brand-100 pt-3">
          <p className="text-[11px] font-semibold tracking-wide text-ink-soft uppercase">Sources</p>
          <ul className="mt-2 space-y-1.5">
            {answer.sources.map((s) => (
              <li key={sourceKey(s)}>
                <SourceLink source={s} />
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="mt-3 text-xs text-ink-muted" data-testid="answer-coverage">
        {coverageText(answer)}
      </p>
    </>
  );
}

function SourceLink({ source }: { source: LibrarySource }) {
  const place =
    source.kind === "transcript"
      ? formatRange(source.start_ms ?? 0, source.end_ms ?? 0)
      : locatorLabel(source.locator_type!, source.number!);
  const Icon = source.kind === "transcript" ? Clock : FileText;
  return (
    <Link
      href={sourceHref(source)}
      className="block rounded-2xl border border-brand-100 bg-white px-3 py-2 transition hover:border-brand-300 hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
    >
      <span className="flex flex-wrap items-center gap-2 text-[13px]">
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-brand-100 px-2 py-0.5 text-[11px] font-semibold text-brand-700">
          <Icon className="size-3" aria-hidden />
          {place}
        </span>
        <span className="min-w-0 font-medium break-words text-ink">{source.title}</span>
        {source.uncertain && <span className="text-[11px] font-semibold text-sky-800">Unclear audio</span>}
      </span>
      {source.quote && (
        <span dir="auto" className="mt-1 block text-[13px] break-words text-ink-muted italic">
          “{source.quote}”
        </span>
      )}
    </Link>
  );
}
