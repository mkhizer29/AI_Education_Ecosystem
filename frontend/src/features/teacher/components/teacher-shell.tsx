"use client";

import { ArrowUpRight, BookOpen, ChevronRight, Menu, Sparkles, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { type ReactNode, useRef, useState } from "react";

import { shortName } from "../lib/format";
import { useTeacherWorkspace } from "../lib/teacher-context";
import { currentSection, isActive, TEACHER_NAV, TEACHER_SETTINGS_NAV, type TeacherNavItem } from "../navigation";
import { Avatar } from "./avatar";
import { BrandMark, OrbAccent } from "./illustrations";
import { SamplePreviewToggle } from "./sample-preview-toggle";
import { Skeleton } from "./skeleton";

function NavLink({
  item,
  pathname,
  onNavigate,
}: {
  item: TeacherNavItem;
  pathname: string;
  onNavigate?: () => void;
}) {
  const active = isActive(item, pathname);
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      className={`group relative flex items-center gap-3 rounded-2xl px-3.5 py-2.5 text-[14px] font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lilac-500 ${
        active
          ? "bg-gradient-to-r from-lilac-100 to-lilac-50 text-lilac-700"
          : "text-ink-muted hover:bg-lilac-50 hover:text-ink"
      }`}
    >
      {active && (
        <span
          aria-hidden
          className="absolute top-2 bottom-2 left-0 w-[3px] rounded-full bg-gradient-to-b from-lilac-400 to-lilac-600"
        />
      )}
      <Icon
        className={`size-[18px] transition ${active ? "text-lilac-600" : "text-ink-soft group-hover:text-lilac-600"}`}
        aria-hidden
      />
      {item.label}
    </Link>
  );
}

function SidebarContent({ pathname, onNavigate }: { pathname: string; onNavigate?: () => void }) {
  const { teacher, identities, classId } = useTeacherWorkspace();
  const className =
    identities.status === "success"
      ? identities.data.classes.find((c) => c.class_id === classId)?.name
      : undefined;

  return (
    <div className="flex h-full flex-col">
      <Link
        href="/teacher"
        onClick={onNavigate}
        className="flex items-center gap-3 rounded-2xl px-2 py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lilac-500"
      >
        <BrandMark />
        <span className="leading-tight">
          <span className="block font-display text-[17px] font-medium text-ink">AI Education</span>
          <span className="block text-xs text-ink-muted">Teacher Virtual TA</span>
        </span>
      </Link>

      <nav aria-label="Teacher workspace" className="mt-8 flex-1 overflow-y-auto">
        <p className="px-3.5 text-[11px] font-semibold tracking-[0.14em] text-ink-soft uppercase">Workspace</p>
        <ul className="mt-2 space-y-1">
          {TEACHER_NAV.map((item) => (
            <li key={item.href}>
              <NavLink item={item} pathname={pathname} onNavigate={onNavigate} />
            </li>
          ))}
        </ul>

        <div className="relative mt-8 overflow-hidden rounded-3xl bg-gradient-to-br from-lilac-100 via-lilac-50 to-white p-4 ring-1 ring-lilac-100">
          <OrbAccent className="-top-3 -right-3 size-14" />
          <Sparkles className="size-5 text-lilac-600" aria-hidden />
          <p className="mt-2 font-display text-[15px] font-medium text-ink">Ask your Virtual TA</p>
          <p className="mt-0.5 text-xs leading-relaxed text-ink-muted">
            Grounded answers about what you taught, with timestamps.
          </p>
          <Link
            href="/teacher/assistant"
            onClick={onNavigate}
            className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-lilac-700 hover:text-lilac-800"
          >
            Open assistant <ChevronRight className="size-3.5" aria-hidden />
          </Link>
        </div>
      </nav>

      <div className="mt-6 space-y-1 border-t border-lilac-100 pt-4">
        <NavLink item={TEACHER_SETTINGS_NAV} pathname={pathname} onNavigate={onNavigate} />
        <Link
          href="/"
          onClick={onNavigate}
          className="flex items-center gap-3 rounded-2xl px-3.5 py-2 text-[13px] text-ink-muted transition hover:bg-lilac-50 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lilac-500"
        >
          <ArrowUpRight className="size-4 text-ink-soft" aria-hidden />
          Back to project home
        </Link>
        <div className="mt-3 flex items-center gap-3 rounded-2xl bg-lilac-50/80 p-3">
          {teacher ? (
            <>
              <Avatar name={teacher.display_name} seed={teacher.user_id} />
              <div className="min-w-0 leading-tight">
                <p className="truncate text-sm font-semibold text-ink">{shortName(teacher.display_name)}</p>
                <p className="truncate text-xs text-ink-muted">{className ?? "Teacher"}</p>
              </div>
            </>
          ) : (
            <>
              <Skeleton className="size-9 rounded-full" />
              <div className="flex-1 space-y-1.5">
                <Skeleton className="h-3 w-24" />
                <Skeleton className="h-2.5 w-32" />
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

export function TeacherShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const { topicName, topicId } = useTeacherWorkspace();

  const closeDrawer = () => {
    setDrawerOpen(false);
    menuButton.current?.focus();
  };

  return (
    <div className="font-teacher min-h-screen w-full overflow-x-clip bg-lilac-50 text-ink antialiased">
      <a
        href="#teacher-main"
        className="sr-only z-50 rounded-full bg-lilac-600 px-4 py-2 text-sm text-white focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Skip to content
      </a>

      {/* Soft background wash */}
      <div aria-hidden className="pointer-events-none fixed inset-0 -z-0 overflow-hidden">
        <div className="absolute -top-40 right-[-10%] size-[520px] rounded-full bg-lilac-200/40 blur-3xl" />
        <div className="absolute bottom-[-20%] left-[20%] size-[460px] rounded-full bg-lilac-100/70 blur-3xl" />
      </div>

      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-72 border-r border-lilac-100 bg-white/85 px-4 py-6 backdrop-blur-xl lg:block">
        <SidebarContent pathname={pathname} />
      </aside>

      {/* Mobile top bar */}
      <div className="sticky top-0 z-30 flex h-16 items-center justify-between border-b border-lilac-100 bg-white/85 px-4 backdrop-blur-xl lg:hidden">
        <Link href="/teacher" className="flex items-center gap-2.5">
          <BrandMark className="size-9" />
          <span className="font-display text-[16px] font-medium">AI Education</span>
        </Link>
        <button
          ref={menuButton}
          type="button"
          onClick={() => setDrawerOpen(true)}
          aria-expanded={drawerOpen}
          aria-controls="teacher-drawer"
          className="grid size-10 place-items-center rounded-full text-ink-muted ring-1 ring-lilac-100 transition hover:bg-lilac-50 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lilac-500"
        >
          <Menu className="size-5" aria-hidden />
          <span className="sr-only">Open navigation</span>
        </button>
      </div>

      {/* Mobile drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-40 lg:hidden" onKeyDown={(e) => e.key === "Escape" && closeDrawer()}>
          <button
            type="button"
            aria-label="Close navigation"
            tabIndex={-1}
            onClick={closeDrawer}
            className="absolute inset-0 bg-ink/25 backdrop-blur-sm"
          />
          <div
            id="teacher-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Navigation"
            className="absolute inset-y-0 left-0 flex w-[86%] max-w-xs flex-col bg-white px-4 py-5 shadow-lift"
          >
            <div className="mb-2 flex justify-end">
              <button
                type="button"
                onClick={closeDrawer}
                autoFocus
                className="grid size-9 place-items-center rounded-full text-ink-muted hover:bg-lilac-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lilac-500"
              >
                <X className="size-5" aria-hidden />
                <span className="sr-only">Close navigation</span>
              </button>
            </div>
            <div className="mb-4">
              <SamplePreviewToggle />
            </div>
            <div className="min-h-0 flex-1">
              <SidebarContent pathname={pathname} onNavigate={() => setDrawerOpen(false)} />
            </div>
          </div>
        </div>
      )}

      <div className="relative lg:pl-72">
        {/* Desktop top bar */}
        <div className="sticky top-0 z-20 hidden h-16 items-center justify-between border-b border-lilac-100/80 bg-lilac-50/75 px-10 backdrop-blur-xl lg:flex">
          <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm text-ink-muted">
            <span>Teacher</span>
            <ChevronRight className="size-3.5 text-ink-soft" aria-hidden />
            <span className="font-medium text-ink">{currentSection(pathname)}</span>
          </nav>
          <div className="flex items-center gap-3">
            <span className="hidden items-center gap-2 rounded-full border border-lilac-100 bg-white px-3 py-1.5 text-[13px] text-ink-muted xl:inline-flex">
              <BookOpen className="size-4 text-lilac-600" aria-hidden />
              Cambridge IGCSE · {topicName(topicId)}
            </span>
            <SamplePreviewToggle />
          </div>
        </div>

        <main id="teacher-main" className="relative mx-auto w-full max-w-7xl px-4 py-7 sm:px-6 lg:px-10 lg:py-9">
          {children}
        </main>
      </div>
    </div>
  );
}
