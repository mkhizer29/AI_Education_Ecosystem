"use client";

import { Clock, Construction, FlaskConical, KeyRound, RefreshCw, TriangleAlert, WifiOff } from "lucide-react";
import type { ReactNode } from "react";

import { type ApiProblem, pendingLabel } from "../lib/api-problem";
import { useSamplePreview } from "../lib/sample-preview";
import { Button } from "./button";

/**
 * Honest rendering of a failed API call. 501 → "Coming soon" with the owning Linear issue;
 * 503 → which env vars to set; network/server errors → retry. Never pretends to succeed.
 */
export function ApiNotice({
  problem,
  subject = "This feature",
  onRetry,
  allowPreview = false,
  compact = false,
}: {
  problem: ApiProblem;
  /** e.g. "Lesson transcripts" — used in the message. */
  subject?: string;
  onRetry?: () => void;
  /** Offer "Preview with sample data" for read endpoints that have sample data. */
  allowPreview?: boolean;
  compact?: boolean;
}) {
  const [preview, setPreview] = useSamplePreview();
  const isPending = problem.kind === "not_implemented";
  // Informational (not an error): "coming soon" and "not ready yet".
  const isCalm = isPending || problem.kind === "conflict";

  let icon: ReactNode;
  let title: string;
  let body: ReactNode;
  switch (problem.kind) {
    case "not_implemented":
      icon = <Construction className="size-5" aria-hidden />;
      title = "Coming soon";
      body = (
        <>
          {subject} isn&apos;t available in the backend yet.{" "}
          <span className="font-medium text-brand-700">{pendingLabel(problem)}</span>.
        </>
      );
      break;
    case "ai_not_configured":
      icon = <KeyRound className="size-5" aria-hidden />;
      title = problem.title;
      body = (
        <>
          {subject} needs an AI provider. Ask an admin to set{" "}
          {(problem.variables ?? []).map((v, i) => (
            <span key={v}>
              {i > 0 && ", "}
              <code className="rounded bg-white/80 px-1 py-0.5 text-[12px]">{v}</code>
            </span>
          ))}{" "}
          in the backend <code className="rounded bg-white/80 px-1 py-0.5 text-[12px]">.env</code>.
        </>
      );
      break;
    case "network":
      icon = <WifiOff className="size-5" aria-hidden />;
      title = problem.title;
      body = problem.message;
      break;
    case "validation":
      icon = <TriangleAlert className="size-5" aria-hidden />;
      title = problem.title;
      body = (
        <ul className="mt-1 list-disc space-y-0.5 pl-4">
          {(problem.fieldErrors ?? []).map((f) => (
            <li key={`${f.field}-${f.message}`}>
              <span className="font-medium">{f.field}</span>: {f.message}
            </li>
          ))}
        </ul>
      );
      break;
    case "conflict":
      icon = <Clock className="size-5" aria-hidden />;
      title = problem.title;
      body = problem.message;
      break;
    default:
      icon = <TriangleAlert className="size-5" aria-hidden />;
      title = problem.title;
      body = problem.message;
  }

  const palette = isCalm
    ? "border-brand-200 bg-paper text-ink"
    : problem.kind === "ai_not_configured"
      ? "border-amber-200 bg-amber-50/70 text-ink"
      : "border-rose-200 bg-rose-50/70 text-ink";
  const iconPalette = isCalm
    ? "bg-brand-100 text-brand-600"
    : problem.kind === "ai_not_configured"
      ? "bg-amber-100 text-amber-700"
      : "bg-rose-100 text-rose-700";

  return (
    <div
      role={isCalm ? "status" : "alert"}
      className={`flex gap-3 rounded-2xl border ${palette} ${compact ? "p-3" : "p-4 sm:p-5"}`}
    >
      <span className={`grid size-9 shrink-0 place-items-center rounded-xl ${iconPalette}`}>
        {icon}
      </span>
      <div className="min-w-0 flex-1 text-sm">
        <p className="font-semibold text-ink">{title}</p>
        <div className="mt-0.5 text-ink-muted">{body}</div>
        {problem.requestId && (
          <p className="mt-1 text-xs text-ink-muted">
            If you report this, include the code <code className="rounded bg-white/80 px-1 py-0.5">{problem.requestId}</code>
          </p>
        )}
        {(onRetry || (allowPreview && isPending && !preview)) && (
          <div className="mt-3 flex flex-wrap gap-2">
            {allowPreview && isPending && !preview && (
              <Button
                size="sm"
                variant="soft"
                icon={<FlaskConical className="size-4" aria-hidden />}
                onClick={() => setPreview(true)}
              >
                Preview with sample data
              </Button>
            )}
            {onRetry && !isPending && (
              <Button
                size="sm"
                variant="secondary"
                icon={<RefreshCw className="size-4" aria-hidden />}
                onClick={onRetry}
              >
                Try again
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
