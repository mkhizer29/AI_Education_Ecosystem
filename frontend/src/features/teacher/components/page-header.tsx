import type { ReactNode } from "react";

export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: string;
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="max-w-2xl">
        {eyebrow && (
          <p className="inline-flex items-center gap-2 rounded-full bg-brand-50 px-3 py-1 text-[11px] font-bold tracking-[0.12em] text-brand-700 uppercase ring-1 ring-brand-100">
            <span aria-hidden className="size-1.5 rounded-full bg-brand-500" />
            {eyebrow}
          </p>
        )}
        <h1 className="mt-3 font-display text-[28px] leading-tight font-extrabold tracking-tight text-ink sm:text-[34px]">
          {title}
        </h1>
        {description && <p className="mt-2 text-[15px] leading-relaxed text-ink-muted">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </header>
  );
}
