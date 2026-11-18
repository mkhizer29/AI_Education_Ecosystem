"use client";

import { FileText, Info, Search } from "lucide-react";
import { useEffect, useState } from "react";

import type { Recording } from "@/lib/api/types";
import { EmptyState } from "../components/empty-state";
import { inputClass, selectClass } from "../components/field";
import { QueryView } from "../components/query-view";
import { formatRange, formatTimestamp } from "../lib/format";
import { getTranscript } from "../lib/teacher-api";
import { useApiQuery } from "../lib/use-api-query";
import { transcriptAvailable } from "../recordings/processing-state";
import { NotReady } from "./not-ready";

function highlight(text: string, term: string) {
  if (!term) return text;
  const parts = text.split(new RegExp(`(${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")})`, "ig"));
  return parts.map((part, i) =>
    part.toLowerCase() === term.toLowerCase() ? (
      <mark key={i} className="rounded bg-lilac-200 px-0.5 text-ink">
        {part}
      </mark>
    ) : (
      part
    ),
  );
}

function scrollToSegment(segmentId: string) {
  document.getElementById(segmentId)?.scrollIntoView({ behavior: "smooth", block: "center" });
}

export function TranscriptPanel({
  recording,
  focusSegmentId,
  onFocus,
  onProcessStarted,
}: {
  recording: Recording;
  /** Segment to scroll to and highlight (evidence chip or "jump to time"). */
  focusSegmentId: string | null;
  onFocus: (segmentId: string) => void;
  onProcessStarted: (recording: Recording) => void;
}) {
  const available = transcriptAvailable(recording);
  // Fetch only once the backend has stored a transcript; the key changes when it becomes available.
  const transcript = useApiQuery(available ? `transcript:${recording.recording_id}` : null, () =>
    getTranscript(recording.recording_id),
  );
  const [search, setSearch] = useState("");
  const loaded = transcript.status === "success";

  useEffect(() => {
    if (focusSegmentId && loaded) scrollToSegment(focusSegmentId);
  }, [focusSegmentId, loaded]);

  if (!available) {
    return <NotReady recording={recording} what="transcript" onStarted={onProcessStarted} />;
  }

  return (
    <QueryView query={transcript} subject="The lesson transcript">
      {(data) => {
        const term = search.trim();
        const segments = term
          ? data.segments.filter((s) => s.text.toLowerCase().includes(term.toLowerCase()))
          : data.segments;
        if (data.segments.length === 0) {
          return (
            <EmptyState
              icon={<FileText className="size-5" aria-hidden />}
              title="No transcript yet"
              description="The transcript appears here once processing has finished."
            />
          );
        }
        // One "jump to" entry per minute of the lesson (first segment starting in that minute).
        const minuteMarks = data.segments.filter(
          (s, i, all) => i === 0 || Math.floor(s.start_ms / 60_000) > Math.floor(all[i - 1].start_ms / 60_000),
        );
        return (
          <div className="space-y-4">
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex flex-col gap-3 sm:flex-row">
                <div className="relative w-full sm:w-64">
                  <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-ink-soft" aria-hidden />
                  <label htmlFor="transcript-search" className="sr-only">
                    Search transcript
                  </label>
                  <input
                    id="transcript-search"
                    type="search"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search transcript"
                    className={`${inputClass} rounded-full pl-11`}
                  />
                </div>
                {minuteMarks.length > 1 && (
                  <div className="w-full sm:w-44">
                    <label htmlFor="transcript-jump" className="sr-only">
                      Jump to time
                    </label>
                    <select
                      id="transcript-jump"
                      value=""
                      onChange={(e) => {
                        if (!e.target.value) return;
                        setSearch("");
                        onFocus(e.target.value);
                        scrollToSegment(e.target.value);
                      }}
                      className={`${selectClass} rounded-full`}
                    >
                      <option value="">Jump to time…</option>
                      {minuteMarks.map((s) => (
                        <option key={s.segment_id} value={s.segment_id}>
                          {formatTimestamp(s.start_ms)}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
              <div className="flex items-center gap-2 text-[13px] text-ink-muted">
                {data.segments.length} segments
                {data.language ? ` · ${data.language.toUpperCase()}` : ""}
              </div>
            </div>
            <p className="flex items-start gap-2 text-xs text-ink-soft">
              <Info className="mt-px size-3.5 shrink-0" aria-hidden />
              Times are segment-level, as reported by the speech-to-text model (not word-level). Speakers are not
              identified.
            </p>
            {segments.length === 0 ? (
              <p className="py-6 text-center text-sm text-ink-muted">No segments mention “{term}”.</p>
            ) : (
              <ol className="space-y-2">
                {segments.map((s) => {
                  const focused = s.segment_id === focusSegmentId;
                  return (
                    <li
                      key={s.segment_id}
                      id={s.segment_id}
                      className={`grid scroll-mt-28 grid-cols-[76px_1fr] gap-4 rounded-2xl p-3.5 transition sm:grid-cols-[96px_1fr] ${
                        focused ? "bg-lilac-100/80 ring-2 ring-lilac-300" : "hover:bg-lilac-50"
                      }`}
                    >
                      <span
                        className="pt-0.5 font-mono text-[12px] font-semibold text-lilac-600"
                        title={formatRange(s.start_ms, s.end_ms)}
                      >
                        {formatTimestamp(s.start_ms)}
                        <span className="block text-[11px] font-normal text-ink-soft">to {formatTimestamp(s.end_ms)}</span>
                      </span>
                      <div className="min-w-0">
                        {s.speaker && <p className="text-[11px] font-semibold tracking-wide text-ink-soft uppercase">{s.speaker}</p>}
                        <p className="text-[15px] leading-relaxed break-words text-ink">{highlight(s.text, term)}</p>
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </div>
        );
      }}
    </QueryView>
  );
}
