import type { ReactNode } from "react";

import { Skeleton } from "./skeleton";

export function StatCard({
  icon,
  label,
  value,
  footnote,
  loading = false,
  accent = "from-lilac-100 to-white",
}: {
  icon: ReactNode;
  label: string;
  /** `null` = not available yet (rendered as an em dash). */
  value: ReactNode | null;
  footnote?: ReactNode;
  loading?: boolean;
  accent?: string;
}) {
  return (
    <div className="group relative overflow-hidden rounded-[24px] border border-lilac-100 bg-white p-5 shadow-soft transition duration-300 hover:shadow-lift motion-safe:hover:-translate-y-0.5">
      <div
        aria-hidden
        className="pointer-events-none absolute -top-10 -right-10 size-28 rounded-full bg-lilac-100/60 blur-2xl transition group-hover:bg-lilac-200/60"
      />
      <span
        className={`relative grid size-11 place-items-center rounded-2xl bg-gradient-to-br ${accent} text-lilac-600 shadow-[inset_0_1px_0_#fff,0_8px_18px_-8px_rgb(114_87_168/0.55)] ring-1 ring-lilac-100`}
      >
        {icon}
      </span>
      <p className="relative mt-4 text-[13px] font-medium text-ink-muted">{label}</p>
      <div className="relative mt-1 font-display text-[30px] leading-none font-medium tracking-tight text-ink">
        {loading ? <Skeleton className="h-8 w-14" /> : (value ?? <span className="text-ink-soft">—</span>)}
      </div>
      {footnote && <div className="relative mt-2 text-xs text-ink-muted">{footnote}</div>}
    </div>
  );
}
