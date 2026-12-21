import type { ReactNode } from "react";

export const inputClass =
  "block w-full rounded-2xl border border-line bg-white px-4 py-2.5 text-sm text-ink " +
  "placeholder:text-ink-soft transition hover:border-brand-200 focus:border-brand-500 focus:outline-none " +
  "focus:ring-4 focus:ring-brand-100 aria-[invalid=true]:border-rose-300 aria-[invalid=true]:ring-rose-100";

// `teacher-select` (globals.css) draws the violet chevron.
export const selectClass = `${inputClass} teacher-select appearance-none pr-10`;

export function Field({
  label,
  htmlFor,
  hint,
  error,
  required,
  children,
  aside,
}: {
  label: string;
  htmlFor: string;
  hint?: ReactNode;
  error?: string;
  required?: boolean;
  children: ReactNode;
  aside?: ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={htmlFor} className="text-sm font-medium text-ink">
          {label}
          {required && (
            <span className="text-brand-600" aria-hidden>
              {" "}
              *
            </span>
          )}
        </label>
        {aside}
      </div>
      {children}
      {error ? (
        <p id={`${htmlFor}-error`} className="text-[13px] font-medium text-rose-600">
          {error}
        </p>
      ) : (
        hint && (
          <p id={`${htmlFor}-hint`} className="text-[13px] text-ink-muted">
            {hint}
          </p>
        )
      )}
    </div>
  );
}

/** aria-describedby value matching the ids Field renders. */
export function describedBy(id: string, error?: string, hint?: ReactNode): string | undefined {
  if (error) return `${id}-error`;
  if (hint) return `${id}-hint`;
  return undefined;
}
