"use client";

import { AudioLines, CloudUpload, FileVideo, RefreshCw, Search, SearchX } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";

import type { Recording, RecordingStatus } from "@/lib/api/types";
import { RecordingStatusBadge } from "../components/badge";
import { Button, ButtonLink } from "../components/button";
import { Card } from "../components/card";
import { EmptyState } from "../components/empty-state";
import { inputClass } from "../components/field";
import { PageHeader } from "../components/page-header";
import { QueryView } from "../components/query-view";
import { formatBytes, formatDate, RECORDING_STATUS_LABEL, RECORDING_STATUSES } from "../lib/format";
import { useTeacherWorkspace } from "../lib/teacher-context";
import { RecordingDetail } from "./recording-detail";
import { useRecordings } from "./use-recordings";

type StatusFilter = RecordingStatus | "all";

function RecordingsBrowser({ recordings: loaded, isSample }: { recordings: Recording[]; isSample: boolean }) {
  const { topicName, identities } = useTeacherWorkspace();
  // Live status reported by the detail panel while it polls (keeps row badges and counts current).
  const [live, setLive] = useState<Record<string, Recording>>({});
  const recordings = loaded.map((r) => {
    const latest = live[r.recording_id];
    return latest && latest.updated_at >= r.updated_at ? latest : r;
  });
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  // The URL is the source of truth, so `?recording=<id>` deep-links and survives a refresh.
  const selectedId = params.get("recording");
  const selectRecording = (id: string) => {
    const next = new URLSearchParams(params.toString());
    next.set("recording", id);
    router.replace(`${pathname}?${next.toString()}`, { scroll: false });
  };
  const classNameOf = (classId: string) =>
    (identities.status === "success" && identities.data.classes.find((c) => c.class_id === classId)?.name) ||
    classId;

  const term = search.trim().toLowerCase();
  const filtered = recordings.filter(
    (r) =>
      (status === "all" || r.status === status) &&
      (!term ||
        r.title.toLowerCase().includes(term) ||
        r.original_filename.toLowerCase().includes(term) ||
        topicName(r.topic_id).toLowerCase().includes(term)),
  );
  const selected = filtered.find((r) => r.recording_id === selectedId) ?? filtered[0] ?? null;
  const counts = Object.fromEntries(
    RECORDING_STATUSES.map((s) => [s, recordings.filter((r) => r.status === s).length]),
  ) as Record<RecordingStatus, number>;

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="relative w-full lg:max-w-sm">
          <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-ink-soft" aria-hidden />
          <label htmlFor="recording-search" className="sr-only">
            Search recordings
          </label>
          <input
            id="recording-search"
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by title, file or topic"
            className={`${inputClass} rounded-full pl-11`}
          />
        </div>
        <div role="group" aria-label="Filter by status" className="flex gap-1.5 overflow-x-auto pb-1 lg:pb-0">
          {(["all", ...RECORDING_STATUSES] as StatusFilter[]).map((s) => {
            const active = status === s;
            const count = s === "all" ? recordings.length : counts[s];
            return (
              <button
                key={s}
                type="button"
                aria-pressed={active}
                onClick={() => setStatus(s)}
                className={`shrink-0 rounded-full px-3.5 py-1.5 text-[13px] font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
                  active
                    ? "bg-brand-gradient text-white shadow-[0_6px_16px_-8px_rgb(106_63_238/0.55)]"
                    : "bg-white text-ink-muted ring-1 ring-brand-100 hover:text-ink"
                }`}
              >
                {s === "all" ? "All" : RECORDING_STATUS_LABEL[s]}
                <span className={`ml-1.5 ${active ? "text-white/80" : "text-ink-soft"}`}>{count}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1.25fr_1fr]">
        <Card className="p-2 sm:p-3">
          {filtered.length === 0 ? (
            <EmptyState
              icon={<SearchX className="size-5" aria-hidden />}
              title="No matching recordings"
              description="Try a different search term or status filter."
              action={
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setSearch("");
                    setStatus("all");
                  }}
                >
                  Clear filters
                </Button>
              }
            />
          ) : (
            <ul className="space-y-1" aria-label="Recordings">
              {filtered.map((r) => {
                const active = selected?.recording_id === r.recording_id;
                return (
                  <li key={r.recording_id}>
                    <button
                      type="button"
                      onClick={() => selectRecording(r.recording_id)}
                      aria-current={active ? "true" : undefined}
                      data-recording-id={r.recording_id}
                      className={`flex w-full items-center gap-3 rounded-[20px] p-3 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
                        active ? "bg-brand-50 ring-1 ring-brand-200" : "hover:bg-brand-50/60"
                      }`}
                    >
                      <span
                        className={`grid size-11 shrink-0 place-items-center rounded-2xl ${
                          active ? "bg-white text-brand-600 shadow-soft" : "bg-brand-50 text-brand-500"
                        }`}
                      >
                        {r.content_type.startsWith("video/") ? (
                          <FileVideo className="size-5" aria-hidden />
                        ) : (
                          <AudioLines className="size-5" aria-hidden />
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[15px] font-medium text-ink">{r.title}</span>
                        <span className="block truncate text-[13px] text-ink-muted">
                          {r.original_filename} · {formatBytes(r.size_bytes)}
                        </span>
                        <span className="block truncate text-xs text-ink-soft">
                          {classNameOf(r.class_id)} · {topicName(r.topic_id)} · {formatDate(r.created_at)}
                        </span>
                      </span>
                      <RecordingStatusBadge status={r.status} />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <Card className="p-6 lg:sticky lg:top-24 lg:self-start">
          {selected ? (
            <RecordingDetail
              key={selected.recording_id}
              recording={selected}
              isSample={isSample}
              onChange={(r) => setLive((prev) => ({ ...prev, [r.recording_id]: r }))}
            />
          ) : (
            <p className="text-sm text-ink-muted">Select a recording to see its details.</p>
          )}
        </Card>
      </div>
    </div>
  );
}

export function RecordingsView() {
  const recordings = useRecordings();
  return (
    <div className="space-y-7">
      <PageHeader
        eyebrow="Recordings"
        title="My recordings"
        description="Upload lessons, follow their processing, and open the analysis when they are ready."
        actions={
          <>
            <Button
              variant="ghost"
              icon={<RefreshCw className="size-4" aria-hidden />}
              onClick={recordings.reload}
              disabled={recordings.status === "loading"}
            >
              Refresh
            </Button>
            <ButtonLink href="/teacher/recordings/new" icon={<CloudUpload className="size-4" aria-hidden />}>
              Upload lesson
            </ButtonLink>
          </>
        }
      />
      <QueryView
        query={recordings}
        subject="Lesson recordings"
        loading={
          <Card className="p-6">
            <div className="space-y-3">
              <div className="h-11 w-full max-w-sm rounded-full bg-brand-100 motion-safe:animate-pulse" />
              <div className="h-40 rounded-3xl bg-brand-100/60 motion-safe:animate-pulse" />
            </div>
          </Card>
        }
      >
        {(data, isSample) =>
          data.recordings.length === 0 ? (
            <Card className="p-6">
              <EmptyState
                icon={<AudioLines className="size-5" aria-hidden />}
                title="No recordings yet"
                description="Upload a short lesson recording to get a transcript, summary and teaching feedback."
                action={<ButtonLink href="/teacher/recordings/new">Upload your first lesson</ButtonLink>}
              />
            </Card>
          ) : (
            <RecordingsBrowser recordings={data.recordings} isSample={isSample} />
          )
        }
      </QueryView>
    </div>
  );
}
