"use client";

import {
  Activity,
  CircleAlert,
  CircleCheck,
  Coins,
  Gauge,
  ListChecks,
  RefreshCw,
  Server,
  ShieldAlert,
  Sparkles,
  Timer,
  TriangleAlert,
} from "lucide-react";
import { useEffect, useState } from "react";

import type { OpsStatus } from "@/lib/api/types";
import { ApiNotice } from "../components/api-notice";
import { Button, ButtonLink } from "../components/button";
import { Card, CardHeader } from "../components/card";
import { PageHeader } from "../components/page-header";
import { SkeletonRows } from "../components/skeleton";
import { StatCard } from "../components/stat-card";
import { type ApiProblem, toProblem } from "../lib/api-problem";
import { formatDateTime } from "../lib/format";
import { getOpsStatus } from "../lib/teacher-api";
import {
  compact,
  COMPONENT_LABEL,
  costText,
  errorShare,
  featureLabel,
  formatMs,
  JOB_LABEL,
  LEVEL_LABEL,
  outcomeLabel,
  REFRESH_MS,
  shortRoute,
  tokens,
  uptime,
} from "./system-state";
import { UsageChart } from "./usage-chart";

const LEVEL_STYLE = {
  ok: "border-emerald-200 bg-emerald-50 text-emerald-900",
  warning: "border-amber-300 bg-amber-50 text-amber-900",
  critical: "border-rose-300 bg-rose-50 text-rose-900",
} as const;
const LEVEL_ICON = { ok: CircleCheck, warning: TriangleAlert, critical: ShieldAlert } as const;

/** Reads the status, then again every 30 seconds while the page is visible. Keeps the last one. */
function useOpsStatus() {
  const [status, setStatus] = useState<OpsStatus | null>(null);
  const [problem, setProblem] = useState<ApiProblem | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const load = async () => {
      if (!document.hidden) {
        try {
          const next = await getOpsStatus();
          if (!cancelled) {
            setStatus(next);
            setProblem(null);
          }
        } catch (error) {
          if (!cancelled) setProblem(toProblem(error));
        }
      }
      if (!cancelled) timer = setTimeout(load, REFRESH_MS);
    };
    void load();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [nonce]);

  return { status, problem, refresh: () => setNonce((n) => n + 1) };
}

export function SystemView() {
  const { status, problem, refresh } = useOpsStatus();
  return (
    <div className="space-y-7">
      <PageHeader
        eyebrow="Settings"
        title="System health"
        description="How the server, the AI services and background work are doing. Updates every 30 seconds."
        actions={
          <>
            <ButtonLink href="/teacher/settings" variant="ghost">
              Back to settings
            </ButtonLink>
            <Button variant="secondary" icon={<RefreshCw className="size-4" aria-hidden />} onClick={refresh}>
              Refresh
            </Button>
          </>
        }
      />
      {problem && <ApiNotice problem={problem} subject="System health" onRetry={refresh} />}
      {status ? <Status status={status} /> : !problem && <SkeletonRows rows={5} label="Loading system health" />}
    </div>
  );
}

function Status({ status }: { status: OpsStatus }) {
  const { requests, ai } = status;
  const Icon = LEVEL_ICON[status.level];
  const slowest = Math.max(...requests.slowest_routes.map((r) => r.p95_ms), 1);
  return (
    <div className="space-y-6" data-testid="system-status">
      <section
        aria-label="Overall status"
        className={`flex flex-wrap items-center gap-4 rounded-[24px] border p-5 ${LEVEL_STYLE[status.level]}`}
      >
        <Icon className="size-7 shrink-0" aria-hidden />
        <div className="min-w-0 flex-1">
          <p role="status" className="font-display text-xl font-bold">
            {LEVEL_LABEL[status.level]}
          </p>
          <p className="text-sm opacity-80">
            Running for {uptime(status.started_at, status.generated_at)} · v{status.version} · checked{" "}
            {formatDateTime(status.generated_at)}
          </p>
        </div>
      </section>

      {status.alerts.length > 0 && (
        <ul className="space-y-3" aria-label="Alerts">
          {status.alerts.map((alert) => {
            const AlertIcon = LEVEL_ICON[alert.level];
            return (
              <li key={alert.code} className={`flex gap-3 rounded-2xl border p-4 text-sm ${LEVEL_STYLE[alert.level]}`}>
                <AlertIcon className="mt-0.5 size-4 shrink-0" aria-hidden />
                <div>
                  <p className="font-semibold">
                    <span className="sr-only">{alert.level}: </span>
                    {alert.message}
                  </p>
                  <p className="mt-0.5 opacity-80">{alert.action}</p>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <section aria-label="Key numbers" className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <StatCard
          icon={<Activity className="size-5" aria-hidden />}
          label="Requests (last hour)"
          value={compact(requests.requests)}
          footnote={`${errorShare(requests)} server errors`}
        />
        <StatCard
          icon={<Timer className="size-5" aria-hidden />}
          label="Slowest 5% of requests take over"
          value={requests.p95_ms === null ? null : formatMs(requests.p95_ms)}
          footnote={`Typical: ${formatMs(requests.median_ms)}`}
        />
        <StatCard
          icon={<Sparkles className="size-5" aria-hidden />}
          label="AI calls today"
          value={compact(ai.today.calls)}
          footnote={`${ai.today.failed} failed · ${ai.today.held_back} held back`}
        />
        <StatCard
          icon={<Coins className="size-5" aria-hidden />}
          label="AI tokens today"
          value={compact(tokens(ai.today))}
          footnote={costText(ai.today, ai.priced)}
        />
      </section>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card className="min-w-0 p-6">
          <CardHeader icon={<Sparkles className="size-[18px]" aria-hidden />} title="AI usage" />
          <div className="mt-5 space-y-5">
            {ai.days.length > 0 && <UsageChart days={ai.days} />}
            <p className="text-[13px] text-ink-muted">
              Last minute: {compact(ai.tokens_last_minute)} of {compact(ai.tokens_per_minute_limit)} tokens allowed by the
              free-tier setting.
            </p>
          </div>
        </Card>

        <Card className="min-w-0 p-6">
          <CardHeader
            icon={<Gauge className="size-[18px]" aria-hidden />}
            title="AI by feature"
            description="Last 7 days. Time is how long the AI service took."
          />
          {ai.features.length === 0 ? (
            <p className="mt-5 text-sm text-ink-muted">No AI calls in the last 7 days.</p>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[30rem] text-left text-[13px] tabular-nums">
                <thead className="text-ink-muted">
                  <tr>
                    {["Feature", "Calls", "Failed", "Tokens", "Typical", "Slowest 5%"].map((h) => (
                      <th key={h} scope="col" className="py-2 pr-3 font-medium">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="text-ink">
                  {ai.features.map((f) => (
                    <tr key={f.feature} className="border-t border-line">
                      <th scope="row" className="py-2 pr-3 font-medium">
                        {featureLabel(f.feature)}
                      </th>
                      <td className="py-2 pr-3">{f.calls}</td>
                      <td className="py-2 pr-3">{f.failed}</td>
                      <td className="py-2 pr-3">{f.audio_seconds > 0 ? `${Math.round(f.audio_seconds / 60)} min audio` : compact(tokens(f))}</td>
                      <td className="py-2 pr-3">{formatMs(f.median_ms)}</td>
                      <td className="py-2 pr-3">{formatMs(f.p95_ms)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {Object.keys(ai.outcomes).length > 0 && (
            <dl className="mt-4 flex flex-wrap gap-x-5 gap-y-1 text-[13px]">
              {Object.entries(ai.outcomes).map(([outcome, count]) => (
                <div key={outcome} className="flex gap-1.5">
                  <dt className="text-ink-muted">{outcomeLabel(outcome)}:</dt>
                  <dd className="font-medium text-ink">{count}</dd>
                </div>
              ))}
            </dl>
          )}
        </Card>

        <Card className="min-w-0 p-6">
          <CardHeader
            icon={<Timer className="size-[18px]" aria-hidden />}
            title="Slowest requests"
            description={`Last ${requests.window_minutes} minutes, since the server started. Bar: slowest 5%.`}
          />
          {requests.slowest_routes.length === 0 ? (
            <p className="mt-5 text-sm text-ink-muted">No requests yet.</p>
          ) : (
            <ul className="mt-4 space-y-3">
              {requests.slowest_routes.map((r) => (
                <li key={`${r.method} ${r.route}`}>
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-[13px]">
                    <span className="min-w-0 font-mono text-[12px] break-all text-ink">
                      {r.method} {shortRoute(r.route)}
                    </span>
                    <span className="text-ink-muted tabular-nums">
                      {formatMs(r.p95_ms)} · {r.requests} {r.requests === 1 ? "request" : "requests"}
                      {r.server_errors > 0 && ` · ${r.server_errors} failed`}
                    </span>
                  </div>
                  <div aria-hidden className="mt-1 h-2 rounded-r bg-brand-50">
                    <div className="h-2 rounded-r bg-brand-600" style={{ width: `max(2px, ${(r.p95_ms / slowest) * 100}%)` }} />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <div className="min-w-0 space-y-6">
          <Card className="p-6">
            <CardHeader icon={<ListChecks className="size-[18px]" aria-hidden />} title="Background work" />
            <ul className="mt-4 space-y-3 text-sm">
              {status.jobs.map((job) => (
                <li key={job.kind} className="rounded-2xl bg-brand-50/60 px-4 py-3">
                  <div className="flex flex-wrap justify-between gap-2">
                    <span className="font-medium text-ink">{JOB_LABEL[job.kind]}</span>
                    <span className="text-ink-muted">
                      {job.active} running{job.stuck > 0 && ` (${job.stuck} stuck)`} · {job.failed_24h} failed in 24 h
                    </span>
                  </div>
                  {Object.keys(job.failure_codes).length > 0 && (
                    <p className="mt-1 text-[13px] text-ink-muted">
                      {Object.entries(job.failure_codes)
                        .map(([code, n]) => `${code.replace(/_/g, " ")} (${n})`)
                        .join(", ")}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          </Card>

          <Card className="p-6">
            <CardHeader icon={<Server className="size-[18px]" aria-hidden />} title="Parts" />
            <ul className="mt-4 space-y-3 text-sm">
              {status.components.map((c) => {
                const PartIcon = c.level === "ok" ? CircleCheck : CircleAlert;
                const colour = { ok: "text-emerald-600", warning: "text-amber-600", critical: "text-rose-600" }[c.level];
                return (
                  <li key={c.name} className="flex items-center justify-between gap-4 border-b border-line pb-3 last:border-0 last:pb-0">
                    <span className="text-ink-muted">{COMPONENT_LABEL[c.name]}</span>
                    <span className="flex items-center gap-2 font-medium text-ink">
                      <PartIcon className={`size-4 ${colour}`} aria-hidden />
                      <span className="sr-only">{c.level}: </span>
                      {c.detail}
                    </span>
                  </li>
                );
              })}
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}
