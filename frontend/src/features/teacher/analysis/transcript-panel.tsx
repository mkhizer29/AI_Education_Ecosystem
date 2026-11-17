"use client";

import { FileText, Search } from "lucide-react";
import { useEffect, useState } from "react";

import { SampleBadge } from "../components/badge";
import { EmptyState } from "../components/empty-state";
import { inputClass } from "../components/field";
import { QueryView } from "../components/query-view";
import { sampleTranscript } from "../demo/sample-data";
import { formatTimestamp } from "../lib/format";
import { getTranscript } from "../lib/teacher-api";
import { useApiQuery } from "../lib/use-api-query";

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

export function TranscriptPanel({
  recordingId,
  focusSegmentId,
}: {
  recordingId: string;
  /** Segment to scroll to and highlight (set when an evidence chip is clicked). */
  focusSegmentId: string | null;
}) {
  const transcript = useApiQuery(`transcript:${recordingId}`, () => getTranscript(recordingId), {
    sample: sampleTranscript(recordingId),
  });
  const [search, setSearch] = useState("");
  const loaded = transcript.status === "success";

  useEffect(() => {
    if (!focusSegmentId || !loaded) return;
    document.getElementById(focusSegmentId)?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [focusSegmentId, loaded]);

  return (
    <QueryView query={transcript} subject="Lesson transcripts" allowPreview>
      {(data, isSample) => {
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
        return (
          <div className="space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="relative w-full sm:max-w-xs">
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
              <div className="flex items-center gap-2 text-[13px] text-ink-muted">
                {isSample && <SampleBadge />}
                {data.segments.length} segments
                {data.language ? ` · ${data.language.toUpperCase()}` : ""}
              </div>
            </div>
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
                      className={`grid scroll-mt-28 grid-cols-[64px_1fr] gap-4 rounded-2xl p-3.5 transition sm:grid-cols-[84px_1fr] ${
                        focused ? "bg-lilac-100/80 ring-2 ring-lilac-300" : "hover:bg-lilac-50"
                      }`}
                    >
                      <span className="pt-0.5 font-mono text-[12px] font-semibold text-lilac-600">
                        {formatTimestamp(s.start_ms)}
                      </span>
                      <div>
                        {s.speaker && <p className="text-[11px] font-semibold tracking-wide text-ink-soft uppercase">{s.speaker}</p>}
                        <p className="text-[15px] leading-relaxed text-ink">{highlight(s.text, term)}</p>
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
