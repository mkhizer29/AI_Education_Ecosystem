"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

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
];

function Logo() {
  return (
    <span className="flex items-center gap-2.5">
      <span className="grid size-9 place-items-center rounded-xl bg-yellow-300 text-teal-950">
        <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M3 8l9-4 9 4-9 4zM7 10v5c0 1.5 2.2 3 5 3s5-1.5 5-3v-5" />
        </svg>
      </span>
      <span className="text-[15px] font-semibold tracking-tight">AI Learn</span>
    </span>
  );
}

/**
 * Student app frame: a dark-teal sidebar (Home, AI Tutor, Practice) beside the page, inside
 * one rounded window. On phones the sidebar becomes a top bar.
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
    // Desktop: the window fills the screen and only the page area scrolls, so the sidebar never
    // moves. Phones: normal page scrolling with the top bar pinned.
    <div className="paper flex min-h-[calc(100dvh-11rem)] flex-col rounded-[28px] border border-border bg-[var(--background)] md:h-[calc(100dvh-11rem)] md:min-h-[34rem] md:flex-row">
      <aside className="sticky top-0 z-30 shrink-0 rounded-t-[27px] bg-[#0f3b38] text-teal-50 md:static md:flex md:w-60 md:flex-col md:rounded-l-[27px] md:rounded-tr-none">
        <div className="flex items-center justify-between gap-3 px-4 py-4 md:block md:px-5 md:py-6">
          <Logo />
          <nav aria-label="Student area" className="flex gap-1 md:mt-8 md:flex-col">
            {NAV.map((item) => {
              const active = item.match(pathname);
              return (
                <Link
                  key={item.label}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={`flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-yellow-300 ${
                    active ? "bg-yellow-300 text-teal-950" : "text-teal-50/75 hover:bg-white/10 hover:text-white"
                  }`}
                >
                  {item.icon}
                  <span className="hidden sm:inline">{item.label}</span>
                </Link>
              );
            })}
          </nav>
        </div>
        <div className="mt-auto hidden items-center gap-3 border-t border-white/10 px-5 py-4 md:flex">
          <span className="grid size-9 place-items-center rounded-full bg-teal-700 text-xs font-semibold">
            {initials}
          </span>
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium">{name ?? "Student"}</span>
            <span className="block text-xs text-teal-50/60">Cambridge IGCSE</span>
          </span>
        </div>
      </aside>
      <div className="min-w-0 flex-1 p-4 sm:p-6 md:overflow-y-auto md:rounded-r-[27px] lg:p-8">{children}</div>
    </div>
  );
}
