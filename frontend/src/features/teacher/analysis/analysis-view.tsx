"use client";

import { AudioLines, CloudUpload, FileText, Lightbulb, ListChecks, Sparkles, Target } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";

import type { EvidenceRef, Recording, TranscriptViewMode } from "@/lib/api/types";
import { AssistantPanel } from "../assistant/assistant-panel";
import { RecordingStatusBadge, SampleBadge } from "../components/badge";
import { ButtonLink } from "../components/button";
import { Card } from "../components/card";
import { EmptyState } from "../components/empty-state";
import { PageHeader } from "../components/page-header";
import { QueryView } from "../components/query-view";
import { RecordingPicker } from "../components/recording-picker";
import { type TabItem, TabPanel, Tabs } from "../components/tabs";
import { formatDate, formatTimestamp } from "../lib/format";
import { useTeacherWorkspace } from "../lib/teacher-context";
import { processingMessage } from "../recordings/processing-state";
import { usePolledRecording } from "../recordings/use-polled-recording";
import { useRecordings } from "../recordings/use-recordings";
import { CoveragePanel } from "./coverage-panel";
import { FeedbackPanel } from "./feedback-panel";
import { SummaryPanel } from "./summary-panel";
import { TranscriptPanel } from "./transcript-panel";
import { parseViewMode } from "./transcript-view-state";

type AnalysisTab = "transcript" | "summary" | "coverage" | "feedback" | "assistant";

const TABS: TabItem<AnalysisTab>[] = [
  { id: "summary", label: "Summary", icon: <ListChecks className="size-4" aria-hidden /> },
  { id: "transcript", label: "Transcript", icon: <FileText className="size-4" aria-hidden /> },
  { id: "coverage", label: "Coverage", icon: <Target className="size-4" aria-hidden /> },
  { id: "feedback", label: "Feedback", icon: <Lightbulb className="size-4" aria-hidden /> },
  { id: "assistant", label: "Virtual TA", icon: <Sparkles className="size-4" aria-hidden /> },
];

function isTab(value: string | null): value is AnalysisTab {
  return TABS.some((t) => t.id === value);
}

function Workspace({ recordings, isSample }: { recordings: Recording[]; isSample: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const { topicName } = useTeacherWorkspace();
  // ?segment= (e.g. an evidence link from the Virtual TA page) opens the transcript at that line.
  const [focusSegmentId, setFocusSegmentId] = useState<string | null>(() => params.get("segment"));

  // The URL is the source of truth so analyses can be linked and bookmarked.
  const requested = params.get("recording");
  const selected =
    recordings.find((r) => r.recording_id === requested) ??
    recordings.find((r) => r.status === "ready") ??
    recordings[0];
  // Follow the real backend status (polls while transcribing/summarising).
  const { recording, update: adoptRecording } = usePolledRecording(selected);
  const rawTab = params.get("tab");
  const tab: AnalysisTab = isTab(rawTab) ? rawTab : "summary";
  // Transcript language view (?view=mixed|english|original); kept in the URL so it survives refresh.
  const viewMode = parseViewMode(params.get("view"));

  function navigate(next: { recording?: string; tab?: AnalysisTab; view?: TranscriptViewMode }) {
    const search = new URLSearchParams(params.toString());
    if (next.recording) search.set("recording", next.recording);
    if (next.tab) search.set("tab", next.tab);
    if (next.view) search.set("view", next.view);
    router.replace(`${pathname}?${search.toString()}`, { scroll: false });
  }

  function jumpToEvidence(evidence: EvidenceRef) {
    setFocusSegmentId(evidence.segment_id ?? null);
    navigate({ tab: "transcript" });
  }

  return (
    <div className="space-y-6">
      <Card className="relative overflow-hidden p-6">
        <div aria-hidden className="absolute -top-16 -right-10 size-48 rounded-full bg-brand-100/80 blur-2xl" />
        <div className="relative flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex min-w-0 items-start gap-4">
            <span className="grid size-14 shrink-0 place-items-center rounded-[20px] bg-brand-900 text-sun-300 shadow-[inset_0_1px_0_rgb(255_255_255/0.4),0_14px_28px_-14px_rgb(106_63_238/0.55)]">
              <AudioLines className="size-6" aria-hidden />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2" aria-live="polite">
                <RecordingStatusBadge status={recording.status} />
                {isSample && <SampleBadge />}
              </div>
              <h2 className="mt-2 font-display text-[22px] leading-snug font-medium text-ink">{recording.title}</h2>
              <p className="mt-1 text-sm text-ink-muted">
                {topicName(recording.topic_id)} · {formatDate(recording.created_at)}
                {recording.duration_ms != null && ` · ${formatTimestamp(recording.duration_ms)}`}
              </p>
            </div>
          </div>
          <RecordingPicker
            id="analysis-recording"
            recordings={recordings}
            value={recording.recording_id}
            onChange={(id) => {
              setFocusSegmentId(null);
              navigate({ recording: id });
            }}
          />
        </div>
        {recording.status !== "ready" && (
          <p role="status" className="relative mt-5 rounded-2xl bg-brand-50 p-3 text-[13px] text-ink-muted">
            {processingMessage(recording)}
          </p>
        )}
      </Card>

      <Tabs
        items={TABS}
        value={tab}
        onChange={(t) => navigate({ tab: t })}
        idPrefix="analysis"
        label="Lesson analysis sections"
      />

      <Card className="p-5 sm:p-7">
        <TabPanel idPrefix="analysis" id={tab}>
          {tab === "transcript" && (
            <TranscriptPanel
              recording={recording}
              mode={viewMode}
              onModeChange={(view) => navigate({ view })}
              focusSegmentId={focusSegmentId}
              onFocus={setFocusSegmentId}
              onProcessStarted={adoptRecording}
            />
          )}
          {tab === "summary" && (
            <SummaryPanel recording={recording} onJump={jumpToEvidence} onProcessStarted={adoptRecording} />
          )}
          {tab === "coverage" && (
            <CoveragePanel
              key={recording.recording_id}
              recording={recording}
              onJump={jumpToEvidence}
              onProcessStarted={adoptRecording}
            />
          )}
          {tab === "feedback" && (
            <FeedbackPanel
              key={recording.recording_id}
              recording={recording}
              onJump={jumpToEvidence}
              onProcessStarted={adoptRecording}
            />
          )}
          {tab === "assistant" && (
            <AssistantPanel key={recording.recording_id} recording={recording} onJump={jumpToEvidence} />
          )}
        </TabPanel>
      </Card>
    </div>
  );
}

export function AnalysisView() {
  const recordings = useRecordings();
  return (
    <div className="space-y-7">
      <PageHeader
        eyebrow="Lesson analysis"
        title="Understand what you taught"
        description="Transcript, summary, coverage of your plan and evidence-linked feedback for each lesson — plus a Virtual TA that answers from the recording."
      />
      <QueryView query={recordings} subject="Lesson recordings (needed for analysis)" allowPreview>
        {(data, isSample) =>
          data.recordings.length === 0 ? (
            <Card className="p-6">
              <EmptyState
                icon={<AudioLines className="size-5" aria-hidden />}
                title="No lessons to analyse yet"
                description="Upload a recording and its analysis will appear here once processed."
                action={
                  <ButtonLink href="/teacher/recordings/new" icon={<CloudUpload className="size-4" aria-hidden />}>
                    Upload lesson
                  </ButtonLink>
                }
              />
            </Card>
          ) : (
            <Workspace recordings={data.recordings} isSample={isSample} />
          )
        }
      </QueryView>
    </div>
  );
}
