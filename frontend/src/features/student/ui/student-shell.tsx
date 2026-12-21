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
    label: "AI Tutor",
    icon: icon("M5 5h14v10H10l-5 4zM9 9h6M9 12h4"),
    match: (p) => p.startsWith("/student/lesson"),
  },
  {
    href: "/student/practice",
    label: "Practice",
    icon: icon("M9 4h6M9 4a2 2 0 0 0-2 2v0h10v0a2 2 0 0 0-2-2M7 6H6a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V7a1 1 0 0 0-1-1h-1M9 13l2 2 4-4"),
    match: (p) => p.startsWith("/student/practice"),
  },
  {
    href: "/student/papers",
    label: "Past papers",
    icon: icon("M7 3h7l5 5v12a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM14 3v5h5M9 13h6M9 17h4"),
    match: (p) => p.startsWith("/student/papers"),
  },
];

/**
 * Student app frame, matching the teacher workspace: airy canvas with a soft aurora wash and a
 * floating frosted-glass sidebar (Home, AI Tutor, Practice, Past papers) with a glowing active item. Desktop:
 * the sidebar stays put while the page scrolls. Phones: a glass top bar with icon tabs.
 */
export function StudentShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const identities = useDemoIdentities();
  const name =
    identities.status === "success"
      ? (identities.data.students.find((s) => s.user_id === DEMO.studentId)?.display_name ?? null)
      : null;
  const initials = name ? name.replace(/\(.*\)/, "").trim().slice(0, 2).toUpperCase() : "··";

  return (
    <div className="relative mx-auto flex min-h-dvh max-w-[1680px] flex-col md:flex-row">
      <div aria-hidden className="aurora-light pointer-events-none fixed inset-0 dark:opacity-40" />
      <aside className="sticky top-0 z-30 shrink-0 md:h-dvh md:w-[260px] md:p-3">
        <div className="glass flex items-center justify-between gap-3 border-b border-border px-4 py-3 md:h-full md:flex-col md:items-stretch md:justify-start md:rounded-[24px] md:border md:border-white md:px-4 md:py-6 md:shadow-soft dark:bg-[var(--surface)]/80 dark:md:border-border">
          <div className="md:px-1">
            <Brand role="Student workspace" tone="theme" />
          </div>
          <nav aria-label="Student area" className="flex gap-1 md:mt-8 md:flex-col">
            <p className="hidden px-3 pb-1 text-[11px] font-bold tracking-[0.14em] text-[var(--muted)] uppercase md:block">
              Learn
            </p>
            {NAV.map((item) => {
              const active = item.match(pathname);
              return (
                <Link
                  key={item.label}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`group flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition-all duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 ${
                    active
                      ? "bg-brand-gradient text-white shadow-glow"
                      : "text-[var(--muted)] hover:bg-brand-50 hover:text-brand-700 dark:hover:bg-white/5 dark:hover:text-brand-200"
                  }`}
                >
                  <span className={`transition-transform duration-200 ${active ? "" : "group-hover:scale-110"}`}>{item.icon}</span>
                  <span className="hidden sm:inline">{item.label}</span>
                </Link>
              );
            })}
          </nav>

          <div className="aurora mt-7 hidden rounded-2xl p-4 shadow-lift md:block">
            <p className="text-sm font-bold">Stuck on a step?</p>
            <p className="mt-1 text-xs leading-relaxed text-white/70">Ask your AI tutor to explain it another way, out loud or in writing.</p>
            <Link
              href={`/student/lesson/${DEMO.lessonId}`}
              className="mt-3 inline-flex items-center gap-1 rounded-full bg-white px-3 py-1.5 text-xs font-bold text-brand-700 transition hover:bg-sun-200 hover:text-brand-950 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            >
              Ask the tutor →
            </Link>
          </div>

          <div className="mt-auto hidden items-center gap-3 rounded-2xl border border-border bg-[var(--surface)] p-3 shadow-soft md:flex">
            <span className="grid size-9 place-items-center rounded-full bg-gradient-to-br from-brand-400 to-pink-400 text-xs font-bold text-white ring-2 ring-white dark:ring-[var(--surface)]">
              {initials}
            </span>
            <span className="min-w-0">
              <span className="block truncate text-sm font-semibold">{name ?? "Student"}</span>
              <span className="block text-xs text-[var(--muted)]">Cambridge IGCSE</span>
            </span>
          </div>
        </div>
      </aside>
      <div className="relative min-w-0 flex-1 p-4 sm:p-6 lg:p-8">{children}</div>
    </div>
  );
}
