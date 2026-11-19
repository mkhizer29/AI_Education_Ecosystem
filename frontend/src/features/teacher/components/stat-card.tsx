import type { ReactNode } from "react";

import { Skeleton } from "./skeleton";

/** A real number with its label. `null` value = not available (em dash), never a made-up figure. */
export function StatCard({
  icon,
  label,
  value,
  footnote,
  loading = false,
  accent = "bg-brand-50 text-brand-700 ring-brand-100",
}: {
  icon: ReactNode;
  label: string;
  /** `null` = not available yet (rendered as an em dash). */
  value: ReactNode | null;
  footnote?: ReactNode;
  loading?: boolean;
  /** Icon tile colours. */
  accent?: string;
}) {
  return (
    <div className="flex flex-col rounded-[22px] border border-line bg-white p-5 shadow-soft transition duration-200 hover:border-brand-200">
      <div className="flex items-start justify-between gap-3">
        {/* Two lines reserved so numbers line up across a row even when a label wraps. */}
        <p className="min-h-[2.6em] text-[13px] leading-snug font-medium text-ink-muted">{label}</p>
        <span className={`grid size-9 shrink-0 place-items-center rounded-xl ring-1 ${accent}`}>{icon}</span>
      </div>
      <div className="mt-3 font-display text-[34px] leading-none font-semibold tracking-tight text-ink tabular-nums">
        {loading ? <Skeleton className="h-8 w-14" /> : (value ?? <span className="text-ink-soft">—</span>)}
      </div>
      {footnote && <div className="mt-2 text-xs text-ink-muted">{footnote}</div>}
    </div>
  );
}
