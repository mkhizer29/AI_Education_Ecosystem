"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

import { DEMO } from "@/lib/demo";

import { useDemoIdentities } from "../lib/curriculum";

const TABS = [
  { href: "/student", label: "Learn", match: (p: string) => p === "/student" || p.startsWith("/student/lesson") },
  { href: "/student/practice", label: "Practice", match: (p: string) => p.startsWith("/student/practice") },
];

/** Student-area navigation: Learn (courses + lessons) and Practice, plus who is signed in. */
export function StudentNav() {
  const pathname = usePathname();
  const identities = useDemoIdentities();
  const name =
    identities.status === "success"
      ? (identities.data.students.find((s) => s.user_id === DEMO.studentId)?.display_name ?? null)
      : null;

  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
      <nav aria-label="Student area" className="flex rounded-full border border-border bg-surface p-1 paper">
        {TABS.map((tab) => {
          const active = tab.match(pathname);
          return (
            <Link
              key={tab.href}
              href={tab.href}
              aria-current={active ? "page" : undefined}
              className={`rounded-full px-4 py-1.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-600 ${
                active
                  ? "bg-teal-700 text-white dark:bg-teal-400 dark:text-teal-950"
                  : "text-muted hover:text-foreground"
              }`}
            >
              {tab.label}
            </Link>
          );
        })}
      </nav>
      {name && (
        <span className="inline-flex items-center gap-2 rounded-full border border-border bg-surface py-1 pl-1 pr-3 text-xs font-medium paper">
          <span className="grid size-6 place-items-center rounded-full bg-yellow-300 text-[11px] font-semibold text-teal-950">
            {name.charAt(0)}
          </span>
          {name}
        </span>
      )}
    </div>
  );
}
