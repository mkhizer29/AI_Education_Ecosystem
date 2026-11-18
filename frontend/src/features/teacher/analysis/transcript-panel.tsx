"use client";

import { FileText, Info, Languages, LoaderCircle, RefreshCw, Search, TriangleAlert } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";

import type { Recording, TranscriptView, TranscriptViewMode } from "@/lib/api/types";
import { ApiNotice } from "../components/api-notice";
import { Button } from "../components/button";
import { EmptyState } from "../components/empty-state";
import { inputClass, selectClass } from "../components/field";
import { SkeletonRows } from "../components/skeleton";
import { formatRange, formatTimestamp } from "../lib/format";
import { getTranscript } from "../lib/teacher-api";
import { useApiQuery } from "../lib/use-api-query";
import { transcriptAvailable } from "../recordings/processing-state";
import { NotReady } from "./not-ready";
import { matchesSearch, transformationTag, VIEW_MODES } from "./transcript-view-state";
import { useTranscriptView } from "./use-transcript-view";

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

/** Segmented control: English + Roman Urdu · English only · Original. */
function ModeToggle({ value, onChange }: { value: TranscriptViewMode; onChange: (mode: TranscriptViewMode) => void }) {
  return (
    <div
      role="radiogroup"
      aria-label="Transcript language"
      className="inline-flex max-w-full gap-1 overflow-x-auto rounded-full bg-lilac-50 p-1 ring-1 ring-lilac-100"
    >
      {VIEW_MODES.map((m) => {
        const active = m.id === value;
        return (
          <button
            key={m.id}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onChange(m.id)}
            className={`shrink-0 rounded-full px-4 py-2 text-[13px] font-medium whitespace-nowrap transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lilac-500 ${
              active ? "bg-white text-lilac-700 shadow-soft ring-1 ring-lilac-200" : "text-ink-muted hover:text-ink"
            }`}
          >
            {m.label}
          </button>
        );
      })}
    </div>
  );
}

type ViewQuery = ReturnType<typeof useTranscriptView>;

function GenerateView({ mode, query }: { mode: TranscriptViewMode; query: ViewQuery }) {
  const label = VIEW_MODES.find((m) => m.id === mode)?.label ?? mode;
  const failed = query.data?.status === "failed";
  return (
    <div className="rounded-[24px] border border-lilac-100 bg-gradient-to-br from-lilac-50 to-white p-6 text-center sm:p-8">
      <span className="mx-auto grid size-12 place-items-center rounded-2xl bg-white text-lilac-600 shadow-soft ring-1 ring-lilac-100">
        {failed ? <TriangleAlert className="size-5" aria-hidden /> : <Languages className="size-5" aria-hidden />}
      </span>
      <h3 className="mt-4 font-display text-lg font-medium text-ink">
        {failed ? `The ${label} view couldn't be generated` : `Show this transcript as ${label}`}
      </h3>
      <p className="mx-auto mt-2 max-w-lg text-sm text-ink-muted">
        {failed
          ? query.data?.error?.message
          : "Lines that contain Urdu are converted once with the Groq LLM and saved, so switching views afterwards is instant. English lines are kept exactly as spoken, and the original transcript is never changed."}
      </p>
      <div className="mt-5 flex justify-center">
        <Button
          loading={query.generating}
          icon={failed ? <RefreshCw className="size-4" aria-hidden /> : <Languages className="size-4" aria-hidden />}
          onClick={query.generate}
        >
          {query.generating ? "Starting…" : failed ? "Try again" : `Generate ${label}`}
        </Button>
      </div>
      {query.generateProblem && (
        <div className="mx-auto mt-4 max-w-lg text-left">
          <ApiNotice problem={query.generateProblem} subject="Transcript conversion" compact />
        </div>
      )}
    </div>
  );
}

function Generating({ mode }: { mode: TranscriptViewMode }) {
  const label = VIEW_MODES.find((m) => m.id === mode)?.label ?? mode;
  return (
    <div role="status" className="rounded-[24px] border border-lilac-100 bg-lilac-50/60 p-6 text-center sm:p-8">
      <LoaderCircle className="mx-auto size-7 text-lilac-600 motion-safe:animate-spin" aria-hidden />
      <h3 className="mt-3 font-display text-lg font-medium text-ink">Preparing the {label} view…</h3>
      <p className="mx-auto mt-1 max-w-md text-sm text-ink-muted">
        Urdu lines are converted in small batches to stay within Groq&apos;s free limits. This updates
        automatically; you can switch views meanwhile.
      </p>
    </div>
  );
}

function Segments({
  view,
  mode,
  focusSegmentId,
  onFocus,
  language,
}: {
  view: TranscriptView;
  mode: TranscriptViewMode;
  focusSegmentId: string | null;
  onFocus: (segmentId: string) => void;
  language: string | null | undefined;
}) {
  const [search, setSearch] = useState("");
  const term = search.trim();
  const all = view.segments;
  const segments = all.filter((s) => matchesSearch(s, term));
  const converted = all.filter((s) => s.transformation !== "none").length;
  const uncertain = all.filter((s) => s.uncertain).length;

  useEffect(() => {
    if (focusSegmentId) scrollToSegment(focusSegmentId);
  }, [focusSegmentId]);

  if (all.length === 0) {
    return (
      <EmptyState
        icon={<FileText className="size-5" aria-hidden />}
        title="No transcript yet"
        description="The transcript appears here once processing has finished."
      />
    );
  }
  // One "jump to" entry per minute of the lesson (first segment starting in that minute).
  const minuteMarks = all.filter(
    (s, i) => i === 0 || Math.floor(s.start_ms / 60_000) > Math.floor(all[i - 1].start_ms / 60_000),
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
        <div className="flex flex-wrap items-center gap-x-2 text-[13px] text-ink-muted">
          <span>{all.length} segments</span>
          {language && <span>· {language.toUpperCase()}</span>}
          {mode !== "original" && <span>· {converted} converted</span>}
          {uncertain > 0 && <span className="text-amber-700">· {uncertain} uncertain</span>}
        </div>
      </div>
      <p className="flex items-start gap-2 text-xs text-ink-soft">
        <Info className="mt-px size-3.5 shrink-0" aria-hidden />
        Times are segment-level, as reported by the speech-to-text model (not word-level). Speakers are not
        identified.{mode !== "original" && " Converted text is an AI rendering of the original line, not a new transcription."}
      </p>
      {segments.length === 0 ? (
        <p className="py-6 text-center text-sm text-ink-muted">No segments mention “{term}”.</p>
      ) : (
        <ol className="space-y-2">
          {segments.map((s) => {
            const focused = s.segment_id === focusSegmentId;
            const tag = transformationTag(s);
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
                  <p dir="auto" className="text-[15px] leading-relaxed break-words text-ink">
                    {highlight(s.text, term)}
                  </p>
                  {(tag || s.uncertain) && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      {tag && (
                        <span className="rounded-full bg-lilac-100 px-2 py-0.5 text-[11px] font-semibold text-lilac-700">
                          {tag}
                        </span>
                      )}
                      {s.uncertain && (
                        <span
                          className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800"
                          title="Low speech-recognition confidence or unclear meaning. Check the original and the audio."
                        >
                          <TriangleAlert className="size-3" aria-hidden />
                          Uncertain
                        </span>
                      )}
                    </div>
                  )}
                  {tag && (
                    <details className="group mt-1.5">
                      <summary className="cursor-pointer text-xs font-medium text-ink-soft hover:text-lilac-700">
                        Original
                      </summary>
                      <p dir="auto" className="mt-1 rounded-xl bg-white/80 p-2.5 text-[13px] leading-relaxed text-ink-muted ring-1 ring-lilac-100">
                        {s.original_text}
                      </p>
                    </details>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}

export function TranscriptPanel({
  recording,
  mode,
  onModeChange,
  focusSegmentId,
  onFocus,
  onProcessStarted,
}: {
  recording: Recording;
  mode: TranscriptViewMode;
  onModeChange: (mode: TranscriptViewMode) => void;
  /** Segment to scroll to and highlight (evidence chip or "jump to time"). */
  focusSegmentId: string | null;
  onFocus: (segmentId: string) => void;
  onProcessStarted: (recording: Recording) => void;
}) {
  const available = transcriptAvailable(recording);
  // All three views are read up front (stored data only), so switching is instant.
  const views = {
    mixed: useTranscriptView(recording.recording_id, "mixed", available),
    english: useTranscriptView(recording.recording_id, "english", available),
    original: useTranscriptView(recording.recording_id, "original", available),
  };
  const query = views[mode];

  // Evidence always points at original segments. If the chosen view isn't generated yet, show the
  // Original view so the cited line is visible (no AI call is made to generate anything).
  const showOriginal = useEffectEvent(() => onModeChange("original"));
  const viewNotReady = query.status === "success" && query.data?.status !== "ready";
  useEffect(() => {
    if (focusSegmentId && viewNotReady && mode !== "original") showOriginal();
  }, [focusSegmentId, viewNotReady, mode]);
  // Detected languages (e.g. "english+urdu") come from the original transcript.
  const transcript = useApiQuery(available ? `transcript:${recording.recording_id}` : null, () =>
    getTranscript(recording.recording_id),
  );

  if (!available) {
    return <NotReady recording={recording} what="transcript" onStarted={onProcessStarted} />;
  }

  const note = VIEW_MODES.find((m) => m.id === mode)?.note;
  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <ModeToggle value={mode} onChange={onModeChange} />
        {note && <p className="text-[13px] text-ink-muted">{note}</p>}
      </div>
      {query.status === "loading" || query.status === "idle" ? (
        <SkeletonRows label="Loading the transcript" />
      ) : query.status === "error" && query.problem ? (
        <ApiNotice problem={query.problem} subject="The lesson transcript" onRetry={query.reload} />
      ) : query.data?.status === "ready" ? (
        <Segments
          view={query.data}
          mode={mode}
          focusSegmentId={focusSegmentId}
          onFocus={onFocus}
          language={transcript.status === "success" ? transcript.data.language : null}
        />
      ) : query.data?.status === "generating" ? (
        <Generating mode={mode} />
      ) : (
        <GenerateView mode={mode} query={query} />
      )}
    </div>
  );
}
