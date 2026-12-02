"use client";

import { Activity, CircleCheck, Construction, Database, FlaskConical, RefreshCw, Server, UserRound } from "lucide-react";

import { ApiError } from "@/lib/api/client";
import { API_BASE_URL } from "@/lib/config";
import { DEMO } from "@/lib/demo";
import { Avatar } from "../components/avatar";
import { Badge } from "../components/badge";
import { Button, ButtonLink } from "../components/button";
import { Card, CardHeader } from "../components/card";
import { PageHeader } from "../components/page-header";
import { QueryView } from "../components/query-view";
import { SamplePreviewToggle } from "../components/sample-preview-toggle";
import { SkeletonRows } from "../components/skeleton";
import { shortName } from "../lib/format";
import {
  getClassInsights,
  getFeedback,
  getHealth,
  getStudentEvidence,
  getSummary,
  getTranscript,
  listRecordings,
  listTeacherAssignments,
} from "../lib/teacher-api";
import { useTeacherWorkspace } from "../lib/teacher-context";
import { useApiQuery } from "../lib/use-api-query";

type Probe = { feature: string; issue: string; run: () => Promise<unknown> };

// A placeholder recording id: 501 means "not built"; 404 would mean "built, no such recording".
const PROBE_RECORDING = "rec_availability_probe";

const PROBES: Probe[] = [
  { feature: "Recording upload & list", issue: "P07", run: () => listRecordings(DEMO.teacherId) },
  { feature: "Transcripts", issue: "P08", run: () => getTranscript(PROBE_RECORDING) },
  { feature: "Lesson summaries", issue: "P08", run: () => getSummary(PROBE_RECORDING) },
  { feature: "Teaching feedback", issue: "P10", run: () => getFeedback(PROBE_RECORDING) },
  { feature: "Class insights", issue: "P15", run: () => getClassInsights(DEMO.classId, DEMO.topicId) },
  { feature: "Student evidence", issue: "P15", run: () => getStudentEvidence(DEMO.studentId, DEMO.topicId) },
  { feature: "Revision assignments", issue: "P15", run: () => listTeacherAssignments(DEMO.teacherId) },
];

type ProbeResult = { feature: string; issue: string; state: "available" | "pending" | "error"; detail: string };

async function runProbes(): Promise<ProbeResult[]> {
  return Promise.all(
    PROBES.map(async ({ feature, issue, run }) => {
      try {
        await run();
        return { feature, issue, state: "available" as const, detail: "Responding" };
      } catch (error) {
        if (error instanceof ApiError && error.isNotImplemented) {
          return { feature, issue, state: "pending" as const, detail: `Waiting for ${issue}` };
        }
        if (error instanceof ApiError && error.code === "not_found") {
          return { feature, issue, state: "available" as const, detail: "Responding" };
        }
        return {
          feature,
          issue,
          state: "error" as const,
          detail: error instanceof Error ? error.message : "Request failed",
        };
      }
    }),
  );
}

export function SettingsView() {
  const { teacher, identities, classId } = useTeacherWorkspace();
  const health = useApiQuery("health", getHealth);
  const probes = useApiQuery("availability", runProbes);
  const classes = identities.status === "success" ? identities.data.classes : [];

  return (
    <div className="space-y-7">
      <PageHeader
        eyebrow="Settings"
        title="Workspace settings"
        description="Your profile, preview options and connection status."
        actions={
          <ButtonLink href="/teacher/settings/system" variant="secondary" icon={<Activity className="size-4" aria-hidden />}>
            System health
          </ButtonLink>
        }
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Card className="p-6">
          <CardHeader icon={<UserRound className="size-[18px]" aria-hidden />} title="Profile" description="Signed in as the seeded demo teacher (login arrives with S01)." />
          <div className="mt-5">
            <QueryView query={identities} subject="Teacher profile">
              {() =>
                teacher ? (
                  <div className="space-y-5">
                    <div className="flex items-center gap-4">
                      <Avatar name={teacher.display_name} seed={teacher.user_id} size="lg" />
                      <div>
                        <p className="font-display text-xl font-medium text-ink">{shortName(teacher.display_name)}</p>
                        <p className="text-sm text-ink-muted">{teacher.display_name}</p>
                      </div>
                    </div>
                    <dl className="grid grid-cols-2 gap-4 rounded-2xl bg-brand-50/70 p-4 text-sm">
                      <div>
                        <dt className="text-xs text-ink-muted">Teacher ID</dt>
                        <dd className="font-mono text-[13px] text-ink">{teacher.user_id}</dd>
                      </div>
                      <div>
                        <dt className="text-xs text-ink-muted">Role</dt>
                        <dd className="text-ink capitalize">{teacher.role}</dd>
                      </div>
                      <div className="col-span-2">
                        <dt className="text-xs text-ink-muted">Classes</dt>
                        <dd className="mt-1 flex flex-wrap gap-2">
                          {classes
                            .filter((c) => c.teacher_id === teacher.user_id)
                            .map((c) => (
                              <Badge key={c.class_id} tone={c.class_id === classId ? "brand" : "neutral"}>
                                {c.name} · {c.students.length} students
                              </Badge>
                            ))}
                        </dd>
                      </div>
                    </dl>
                  </div>
                ) : (
                  <p className="text-sm text-ink-muted">The demo teacher was not found in the seeded identities.</p>
                )
              }
            </QueryView>
          </div>
        </Card>

        <Card className="p-6">
          <CardHeader icon={<FlaskConical className="size-[18px]" aria-hidden />} title="Sample data preview" />
          <div className="mt-4 space-y-4 text-sm text-ink-muted">
            <p>
              Some teacher features are still being built. Turn this on to fill those screens with clearly labelled sample
              data so the workflow can be explored and demonstrated.
            </p>
            <ul className="list-disc space-y-1 pl-5">
              <li>Applies only to features that are not available yet (HTTP 501).</li>
              <li>Real data is always shown when the backend provides it.</li>
              <li>Uploads, questions and assignments are always sent to the real backend.</li>
            </ul>
            <SamplePreviewToggle />
          </div>
        </Card>

        <Card className="p-6">
          <CardHeader
            icon={<Server className="size-[18px]" aria-hidden />}
            title="Backend connection"
            action={
              <Button variant="ghost" size="sm" icon={<RefreshCw className="size-4" aria-hidden />} onClick={health.reload}>
                Re-check
              </Button>
            }
          />
          <div className="mt-5">
            <QueryView query={health} subject="Backend health" loading={<SkeletonRows rows={2} />}>
              {(data) => (
                <dl className="space-y-3 text-sm">
                  {[
                    ["API", `${data.status} · v${data.version} · ${data.environment}`, data.status === "ok"],
                    ["Database", data.database, data.database === "ok"],
                    ["LLM provider", data.ai.llm.configured ? (data.ai.llm.provider ?? "configured") : "Not configured", data.ai.llm.configured],
                    ["Speech-to-text", data.ai.speech_to_text.configured ? (data.ai.speech_to_text.provider ?? "configured") : "Not configured", data.ai.speech_to_text.configured],
                    ["Text-to-speech", data.ai.text_to_speech.configured ? (data.ai.text_to_speech.provider ?? "configured") : "Not configured", data.ai.text_to_speech.configured],
                  ].map(([label, value, ok]) => (
                    <div key={String(label)} className="flex items-center justify-between gap-4 border-b border-brand-100 pb-3 last:border-0">
                      <dt className="text-ink-muted">{label}</dt>
                      <dd className="flex items-center gap-2 font-medium text-ink">
                        <span className={`size-2 rounded-full ${ok ? "bg-emerald-500" : "bg-amber-400"}`} aria-hidden />
                        {String(value)}
                      </dd>
                    </div>
                  ))}
                  <div className="flex items-center justify-between gap-4 pt-1">
                    <dt className="text-ink-muted">Endpoint</dt>
                    <dd className="truncate font-mono text-[12px] text-ink">{API_BASE_URL}</dd>
                  </div>
                </dl>
              )}
            </QueryView>
          </div>
        </Card>

        <Card className="p-6">
          <CardHeader
            icon={<Database className="size-[18px]" aria-hidden />}
            title="Feature availability"
            description="Checked live against the backend."
            action={
              <Button variant="ghost" size="sm" icon={<RefreshCw className="size-4" aria-hidden />} onClick={probes.reload}>
                Re-check
              </Button>
            }
          />
          <div className="mt-5">
            <QueryView query={probes} subject="Feature availability" loading={<SkeletonRows rows={3} />}>
              {(results) => (
                <ul className="space-y-2">
                  {results.map((r) => (
                    <li key={r.feature} className="flex items-center justify-between gap-3 rounded-2xl bg-brand-50/60 px-4 py-3 text-sm">
                      <span className="flex items-center gap-2.5 text-ink">
                        {r.state === "available" ? (
                          <CircleCheck className="size-4 text-emerald-600" aria-hidden />
                        ) : (
                          <Construction className="size-4 text-brand-500" aria-hidden />
                        )}
                        {r.feature}
                      </span>
                      <Badge tone={r.state === "available" ? "success" : r.state === "pending" ? "brand" : "danger"}>
                        {r.state === "available" ? "Available" : r.state === "pending" ? `Pending · ${r.issue}` : "Error"}
                      </Badge>
                    </li>
                  ))}
                </ul>
              )}
            </QueryView>
          </div>
        </Card>
      </div>
    </div>
  );
}
