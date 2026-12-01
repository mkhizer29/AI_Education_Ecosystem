"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import { Brand } from "@/components/brand";
import { DEMO } from "@/lib/demo";

import { useDemoIdentities } from "../lib/curriculum";

type NavItem = {
  href: string;
  label: string;
  icon: ReactNode;
  match: (path: string) => boolean;
};

const icon = (d: string) => (
  <svg viewBox="0 0 24 24" className="size-[18px] shrink-0" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d={d} />
  </svg>
);

const NAV: NavItem[] = [
  {
    href: "/student",
    label: "Home",
    icon: icon("M4 11l8-6 8 6v8a1 1 0 0 1-1 1h-4v-6H9v6H5a1 1 0 0 1-1-1z"),
    match: (p) => p === "/student",
  },
  {
    href: `/student/lesson/${DEMO.lessonId}`,
    label: "Lesson",
    icon: icon("M5 5h14v10H10l-5 4zM9 9h6M9 12h4"),
    match: (p) => p.startsWith("/student/lesson"),
  },
  {
    href: "/student/practice",
    label: "Practice",
    icon: icon("M9 4h6M9 4a2 2 0 0 0-2 2v0h10v0a2 2 0 0 0-2-2M7 6H6a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V7a1 1 0 0 0-1-1h-1M9 13l2 2 4-4"),
    match: (p) => p.startsWith("/student/practice"),
  },
];

/**
 * Student app frame: a plain sidebar on the left edge (Home, Lesson, Practice) and the page.
 * Desktop: the sidebar stays put while the page scrolls. Phones: a top bar with tabs.
 */
export function StudentShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const identities = useDemoIdentities();
  const name =
    identities.status === "success"
      ? (identities.data.students.find((s) => s.user_id === DEMO.studentId)?.display_name ?? null)
      : null;
  const shortName = name ? name.replace(/\(.*\)/, "").trim() : null;
  const initials = shortName ? shortName.slice(0, 1).toUpperCase() : "·";

  return (
    <div className="relative mx-auto flex min-h-dvh max-w-[1600px] flex-col md:flex-row">
      <aside className="sticky top-0 z-30 shrink-0 border-b border-border bg-[var(--surface)] md:h-dvh md:w-[232px] md:border-r md:border-b-0">
        <div className="flex items-center justify-between gap-3 px-4 py-3 md:h-full md:flex-col md:items-stretch md:justify-start md:px-4 md:py-6">
          <div className="md:px-2">
            <Brand role="Student" tone="theme" />
          </div>
          <nav aria-label="Student area" className="flex gap-1 md:mt-8 md:flex-col">
            {NAV.map((item) => {
              const active = item.match(pathname);
              return (
                <Link
                  key={item.label}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`flex items-center gap-3 rounded-md px-3 py-2 text-[15px] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                    active
                      ? "bg-[var(--background)] font-semibold text-[var(--foreground)] md:shadow-[inset_2px_0_0_var(--accent)]"
                      : "text-[var(--muted)] hover:text-[var(--foreground)]"
                  }`}
                >
                  {item.icon}
                  <span className="hidden sm:inline">{item.label}</span>
                </Link>
              );
            })}
          </nav>

          <div className="mt-auto hidden items-center gap-3 border-t border-border px-2 pt-4 md:flex">
            <span className="grid size-8 place-items-center rounded-full bg-[var(--background)] font-display text-sm font-semibold text-[var(--foreground)] ring-1 ring-border">
              {initials}
            </span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold">{shortName ?? "Student"}</span>
              <span className="block text-xs text-[var(--muted)]">Cambridge IGCSE · Year 10</span>
            </span>
          </div>
        </div>
      </aside>
      <main className="relative min-w-0 flex-1 px-4 py-6 sm:px-8 lg:px-12 lg:py-10">{children}</main>
    </div>
  );
}
