"use client";

import { AudioLines, CloudUpload, ScanText, ShieldCheck } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import type { Recording } from "@/lib/api/types";
import { RecordingStatusBadge, SampleBadge } from "../components/badge";
import { ButtonLink } from "../components/button";
import { Card } from "../components/card";
import { EmptyState } from "../components/empty-state";
import { OrbAccent } from "../components/illustrations";
import { PageHeader } from "../components/page-header";
import { QueryView } from "../components/query-view";
import { formatDate } from "../lib/format";
import { useRecordings } from "../recordings/use-recordings";
import { AssistantPanel } from "./assistant-panel";
import { evidenceHref } from "./ta-state";

function Conversation({ recordings, isSample }: { recordings: Recording[]; isSample: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const requested = params.get("recording");
  const recording =
    recordings.find((r) => r.recording_id === requested) ??
    recordings.find((r) => r.status === "ready") ??
    recordings[0];

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[320px_1fr]">
      <div className="space-y-4">
        <Card className="p-3">
          <p className="px-3 pt-2 pb-3 text-xs font-semibold tracking-[0.12em] text-ink-soft uppercase">
            Choose a lesson
          </p>
          <ul className="space-y-1" aria-label="Lessons">
            {recordings.map((r) => {
              const active = r.recording_id === recording.recording_id;
              return (
                <li key={r.recording_id}>
                  <button
                    type="button"
                    aria-current={active ? "true" : undefined}
                    onClick={() => router.replace(`${pathname}?recording=${r.recording_id}`, { scroll: false })}
                    className={`w-full rounded-[18px] p-3 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lilac-500 ${
                      active ? "bg-lilac-50 ring-1 ring-lilac-200" : "hover:bg-lilac-50/60"
                    }`}
                  >
                    <span className="block truncate text-sm font-medium text-ink">{r.title}</span>
                    <span className="mt-1.5 flex items-center justify-between gap-2">
                      <span className="text-xs text-ink-muted">{formatDate(r.created_at)}</span>
                      <RecordingStatusBadge status={r.status} />
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </Card>
        <div className="relative overflow-hidden rounded-[24px] bg-gradient-to-br from-lilac-100 to-white p-5 ring-1 ring-lilac-100">
          <OrbAccent className="-right-4 -bottom-4 size-16" />
          <ShieldCheck className="size-5 text-lilac-600" aria-hidden />
          <p className="mt-2 text-sm font-medium text-ink">Grounded, not guessed</p>
          <p className="mt-1 text-[13px] leading-relaxed text-ink-muted">
            The assistant answers only from the selected lesson’s transcript, cites timestamps you can
            open, and says when the recording doesn’t contain the answer.
          </p>
        </div>
      </div>

      <Card className="p-5 sm:p-7">
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-lilac-100 pb-5">
          <div className="min-w-0">
            <p className="text-xs text-ink-muted">Asking about</p>
            <p className="truncate font-display text-lg font-medium text-ink">{recording.title}</p>
          </div>
          <div className="flex items-center gap-2">
            {isSample && <SampleBadge />}
            <ButtonLink
              href={`/teacher/analysis?recording=${recording.recording_id}&tab=transcript`}
              variant="secondary"
              size="sm"
              icon={<ScanText className="size-4" aria-hidden />}
            >
              Open transcript
            </ButtonLink>
          </div>
        </div>
        <AssistantPanel
          key={recording.recording_id}
          recording={recording}
          onJump={(evidence) =>
            router.push(evidenceHref(recording.recording_id, evidence.segment_id ?? ""))
          }
        />
      </Card>
    </div>
  );
}

export function AssistantView() {
  const recordings = useRecordings();
  return (
    <div className="space-y-7">
      <PageHeader
        eyebrow="Virtual TA"
        title="Your teaching assistant"
        description="Ask questions about any lesson you recorded and get answers backed by evidence from the transcript."
      />
      <QueryView query={recordings} subject="Lesson recordings (the Virtual TA answers from them)" allowPreview>
        {(data, isSample) =>
          data.recordings.length === 0 ? (
            <Card className="p-6">
              <EmptyState
                icon={<AudioLines className="size-5" aria-hidden />}
                title="Upload a lesson to start asking"
                description="The Virtual TA answers from your recordings, so it needs at least one."
                action={
                  <ButtonLink href="/teacher/recordings/new" icon={<CloudUpload className="size-4" aria-hidden />}>
                    Upload lesson
                  </ButtonLink>
                }
              />
            </Card>
          ) : (
            <Conversation recordings={data.recordings} isSample={isSample} />
          )
        }
      </QueryView>
    </div>
  );
}
