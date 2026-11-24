import type { HTMLAttributes, ReactNode } from "react";

/** White card on the airy canvas: soft hairline border and a gentle violet-tinted shadow. */
export function Card({ className = "", ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div className={`rounded-[24px] border border-line bg-white shadow-soft ${className}`} {...rest} />;
}

export function CardHeader({
  title,
  description,
  action,
  icon,
  id,
}: {
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  icon?: ReactNode;
  id?: string;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex min-w-0 items-start gap-3">
        {icon && (
          <span className="mt-0.5 grid size-10 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-brand-50 to-brand-100 text-brand-700 ring-1 ring-brand-100">
            {icon}
          </span>
        )}
        <div className="min-w-0">
          <h2 id={id} className="font-display text-[18px] font-bold tracking-tight text-ink">
            {title}
          </h2>
          {description && <p className="mt-0.5 text-sm text-ink-muted">{description}</p>}
        </div>
      </div>
      {action && <div className="flex shrink-0 items-center gap-2">{action}</div>}
    </div>
  );
}
