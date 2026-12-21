import type { ReactNode } from "react";

import type { ApiError } from "@/lib/api/client";

/** Shimmering placeholder lines while a request is in flight. */
export function Skeleton({ lines = 3, className = "" }: { lines?: number; className?: string }) {
  return (
    <div className={`space-y-2.5 ${className}`} aria-hidden>
      {Array.from({ length: lines }, (_, i) => (
        <div
          key={i}
          className="h-3.5 animate-pulse rounded-full bg-border/80"
          style={{ width: `${92 - ((i * 17) % 40)}%` }}
        />
      ))}
    </div>
  );
}

export function LoadingBlock({ label, lines = 3 }: { label: string; lines?: number }) {
  return (
    <div role="status" aria-live="polite" className="space-y-3">
      <span className="sr-only">{label}</span>
      <Skeleton lines={lines} />
    </div>
  );
}

/** Human explanation for each kind of API failure the student UI can hit. */
export function describeError(error: ApiError): { title: string; body: string } {
  if (error.code === "network_error") {
    return {
      title: "Can't reach the learning server",
      body: "The backend isn't responding. Start it with 'npm run dev:backend' and try again.",
    };
  }
  if (error.isNotImplemented) {
    const issue = typeof error.details?.issue === "string" ? error.details.issue : null;
    const owner = typeof error.details?.owner === "string" ? error.details.owner : null;
    return {
      title: issue ? `Not built yet (${issue})` : "Not built yet",
      body: `The server knows this endpoint, but its behaviour hasn't been implemented${
        issue ? ` — it arrives with ${issue}${owner ? ` (${owner})` : ""}` : ""
      }.`,
    };
  }
  if (error.code === "ai_not_configured") {
    return {
      title: "AI provider not configured",
      body: "The server needs an AI provider key before it can answer. See .env.example in the repository.",
    };
  }
  if (error.code === "forbidden") {
    return { title: "Not available", body: error.message };
  }
  if (error.code === "not_found") {
    return { title: "Not found", body: error.message };
  }
  return { title: "Something went wrong", body: error.message };
}

export function ErrorNotice({
  error,
  onRetry,
  compact = false,
}: {
  error: ApiError;
  onRetry?: () => void;
  compact?: boolean;
}) {
  const { title, body } = describeError(error);
  const pending = error.isNotImplemented || error.code === "ai_not_configured";
  const tone = pending
    ? "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-100"
    : "border-red-200 bg-red-50 text-red-900 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-100";
  return (
    <div role={pending ? "status" : "alert"} className={`rounded-xl border ${tone} ${compact ? "p-3" : "p-4"}`}>
      <p className="text-sm font-semibold">{title}</p>
      <p className="mt-1 text-sm opacity-90">{body}</p>
      {onRetry && error.code !== "not_found" && (
        <button
          type="button"
          onClick={onRetry}
          className="mt-3 rounded-lg border border-current/25 px-3 py-1.5 text-xs font-medium hover:bg-black/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 dark:hover:bg-white/10"
        >
          Try again
        </button>
      )}
    </div>
  );
}

export function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-border px-4 py-6 text-center">
      <p className="text-sm font-medium">{title}</p>
      {children && <div className="mt-1 text-sm text-muted">{children}</div>}
    </div>
  );
}

/** Small tag marking a control whose behaviour belongs to a later Linear issue. */
export function ComingIn({ issue, className = "" }: { issue: string; className?: string }) {
  return (
    <span
      className={`inline-flex items-center rounded-full bg-sun-100 px-2 py-0.5 text-[11px] font-medium text-sun-800 dark:bg-sun-950/60 dark:text-sun-200 ${className}`}
    >
      Coming in {issue}
    </span>
  );
}
