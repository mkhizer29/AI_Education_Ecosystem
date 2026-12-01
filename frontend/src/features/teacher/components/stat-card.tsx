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
    <div className="card-hover group relative flex flex-col overflow-hidden rounded-[22px] border border-line bg-white p-5 shadow-soft">
      <span aria-hidden className="pointer-events-none absolute -top-10 -right-10 size-28 rounded-full bg-brand-100/60 opacity-0 blur-2xl transition-opacity duration-300 group-hover:opacity-100" />
      <div className="flex items-start justify-between gap-3">
        {/* Two lines reserved so numbers line up across a row even when a label wraps. */}
        <p className="min-h-[2.6em] text-[13px] leading-snug font-medium text-ink-muted">{label}</p>
        <span className={`relative grid size-10 shrink-0 place-items-center rounded-xl ring-1 transition-transform duration-300 group-hover:scale-110 group-hover:-rotate-6 ${accent}`}>{icon}</span>
      </div>
      <div className="relative mt-3 font-display text-[36px] leading-none font-extrabold tracking-tight text-ink tabular-nums">
        {loading ? <Skeleton className="h-8 w-14" /> : (value ?? <span className="text-ink-soft">—</span>)}
      </div>
      {footnote && <div className="mt-2 text-xs text-ink-muted">{footnote}</div>}
    </div>
  );
}
