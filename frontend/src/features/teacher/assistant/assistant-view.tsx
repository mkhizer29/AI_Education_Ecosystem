"use client";

import { LibraryBig, ScanText, ShieldCheck } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

import type { Recording } from "@/lib/api/types";
import { RecordingStatusBadge, SampleBadge } from "../components/badge";
import { ButtonLink } from "../components/button";
import { Card } from "../components/card";
import { PageHeader } from "../components/page-header";
import { QueryView } from "../components/query-view";
import { formatDate } from "../lib/format";
import { useRecordings } from "../recordings/use-recordings";
import { AssistantPanel } from "./assistant-panel";
import { LibraryChat } from "./library-chat";
import { evidenceHref } from "./ta-state";

function Conversation({ recordings, isSample }: { recordings: Recording[]; isSample: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const requested = params.get("recording");
  // `?recording=` links (dashboard, analysis) open that lesson; otherwise ask across everything.
  const recording =
    params.get("scope") === "library" ? undefined : recordings.find((r) => r.recording_id === requested);

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-[320px_1fr]">
      <div className="space-y-4">
        <button
          type="button"
          aria-current={recording ? undefined : "true"}
          onClick={() => router.replace(`${pathname}?scope=library`, { scroll: false })}
          className={`flex w-full items-center gap-3 rounded-[24px] border p-4 text-left shadow-soft transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
            recording ? "border-line bg-white hover:border-brand-300" : "border-brand-300 bg-brand-50"
          }`}
        >
          <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-brand-100 text-brand-700">
            <LibraryBig className="size-5" aria-hidden />
          </span>
          <span className="min-w-0">
            <span className="block text-sm font-semibold text-ink">Everything</span>
            <span className="block text-xs text-ink-muted">All my lessons and documents</span>
          </span>
        </button>
        {recordings.length > 0 && (
          <Card className="p-3">
            <p className="px-3 pt-2 pb-3 text-xs font-semibold tracking-[0.12em] text-ink-soft uppercase">
              Or choose one lesson
            </p>
            <ul className="space-y-1" aria-label="Lessons">
              {recordings.map((r) => {
                const active = r.recording_id === recording?.recording_id;
                return (
                  <li key={r.recording_id}>
                    <button
                      type="button"
                      aria-current={active ? "true" : undefined}
                      onClick={() => router.replace(`${pathname}?recording=${r.recording_id}`, { scroll: false })}
                      className={`w-full rounded-[18px] p-3 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 ${
                        active ? "bg-brand-50 ring-1 ring-brand-200" : "hover:bg-brand-50/60"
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
        )}
        <div className="relative overflow-hidden rounded-[24px] border border-line bg-paper p-5">
          <ShieldCheck className="size-5 text-brand-600" aria-hidden />
          <p className="mt-2 text-sm font-medium text-ink">Grounded, not guessed</p>
          <p className="mt-1 text-[13px] leading-relaxed text-ink-muted">
            The assistant answers only from your own lessons and documents, cites the times and pages it used, and says
            when it couldn’t find an answer.
          </p>
        </div>
      </div>

      <Card className="min-w-0 p-5 sm:p-7">
        {!recording ? (
          <LibraryChat />
        ) : (
          <>
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-brand-100 pb-5">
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
              onJump={(evidence) => router.push(evidenceHref(recording.recording_id, evidence.segment_id ?? ""))}
            />
          </>
        )}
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
        description="Ask about your lessons and documents and get answers that link to the exact time or page."
      />
      <QueryView query={recordings} subject="Lesson recordings (the Virtual TA answers from them)" allowPreview>
        {(data, isSample) => <Conversation recordings={data.recordings} isSample={isSample} />}
      </QueryView>
    </div>
  );
}
