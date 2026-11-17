import type { ReactNode } from "react";

export type PlannedModule = { issue: string; title: string; description: string };

/** Clearly marks a page as a placeholder and lists the Linear issues that will fill it. */
export function ModulePlaceholder({
  role,
  owner,
  summary,
  modules,
  children,
}: {
  role: string;
  owner: string;
  summary: string;
  modules: PlannedModule[];
  children?: ReactNode;
}) {
  return (
    <div className="space-y-8">
      <section className="space-y-3">
        <p className="inline-block rounded-full bg-warning-bg px-3 py-1 text-xs font-medium text-warning-fg">
          Placeholder — not implemented yet
        </p>
        <h1 className="text-2xl font-semibold tracking-tight">{role}</h1>
        <p className="max-w-2xl text-muted">{summary}</p>
        <p className="text-sm text-muted">
          Owner: <span className="font-medium text-foreground">{owner}</span>
        </p>
      </section>

      <section>
        <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-muted">
          Planned modules (Linear M1)
        </h2>
        <ul className="grid gap-3 sm:grid-cols-2">
          {modules.map((m) => (
            <li key={m.issue} className="rounded-lg border border-border bg-surface p-4">
              <p className="font-mono text-xs text-muted">{m.issue}</p>
              <p className="font-medium">{m.title}</p>
              <p className="mt-1 text-sm text-muted">{m.description}</p>
            </li>
          ))}
        </ul>
      </section>

      {children}
    </div>
  );
}
