"use client";

import { ArrowLeftRight, BookOpen, ChevronRight, Menu, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { ArtTile } from "@/components/brand-art";
import { Brand } from "@/components/brand";
import { shortName } from "../lib/format";
import { useTeacherWorkspace } from "../lib/teacher-context";
import { currentSection, isActive, TEACHER_NAV, TEACHER_SETTINGS_NAV, type TeacherNavItem } from "../navigation";
import { Avatar } from "./avatar";
import { SamplePreviewToggle } from "./sample-preview-toggle";

const focusRing = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500";

function NavLink({ item, pathname, onNavigate }: { item: TeacherNavItem; pathname: string; onNavigate?: () => void }) {
  const active = isActive(item, pathname);
  const Icon = item.icon;
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      className={`group flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition-all duration-200 ${focusRing} ${
        active
          ? "bg-brand-gradient text-white shadow-glow"
          : "text-ink-muted hover:bg-brand-50 hover:text-brand-700"
      }`}
    >
      <Icon className={`size-[18px] shrink-0 transition-transform duration-200 ${active ? "" : "group-hover:scale-110"}`} aria-hidden />
      {item.label}
    </Link>
  );
}

function SidebarContent({ pathname, onNavigate }: { pathname: string; onNavigate?: () => void }) {
  const { teacher, identities, classId } = useTeacherWorkspace();
  const className =
    identities.status === "success" ? identities.data.classes.find((c) => c.class_id === classId)?.name : undefined;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="px-1">
        <Brand role="Teacher workspace" onNavigate={onNavigate} />
      </div>

      <nav aria-label="Teacher workspace" className="mt-8 min-h-0 flex-1 overflow-y-auto">
        <p className="px-3 text-[11px] font-bold tracking-[0.14em] text-ink-soft uppercase">Workspace</p>
        <ul className="mt-2 space-y-1">
          {TEACHER_NAV.map((item) => (
            <li key={item.href}>
              <NavLink item={item} pathname={pathname} onNavigate={onNavigate} />
            </li>
          ))}
        </ul>

        <div className="aurora relative mt-7 rounded-2xl p-4 shadow-lift">
          <ArtTile kind="spark" size={36} tilt={-8} float={false} className="absolute top-3 right-3" />
          <p className="text-sm font-semibold text-white">Ask your Virtual TA</p>
          <p className="mt-1 pr-8 text-xs leading-relaxed text-white/70">Answers from your own lessons, with timestamps.</p>
          <Link
            href="/teacher/assistant"
            onClick={onNavigate}
            className={`mt-3 inline-flex items-center gap-1 rounded-full bg-white px-3 py-1.5 text-xs font-bold text-brand-700 transition hover:bg-sun-200 hover:text-brand-950 ${focusRing}`}
          >
            Open assistant <ChevronRight className="size-3.5" aria-hidden />
          </Link>
        </div>
      </nav>

      <div className="mt-5 space-y-1 border-t border-line pt-4">
        <NavLink item={TEACHER_SETTINGS_NAV} pathname={pathname} onNavigate={onNavigate} />
        <Link
          href="/student"
          onClick={onNavigate}
          className={`flex items-center gap-3 rounded-xl px-3 py-2 text-[13px] font-medium text-ink-muted transition-colors hover:bg-brand-50 hover:text-brand-700 ${focusRing}`}
        >
          <ArrowLeftRight className="size-4" aria-hidden />
          Student workspace
        </Link>
        <div className="mt-3 flex items-center gap-3 rounded-2xl border border-line bg-white p-3 shadow-soft">
          {teacher ? (
            <>
              <Avatar name={teacher.display_name} seed={teacher.user_id} />
              <div className="min-w-0 leading-tight">
                <p className="truncate text-sm font-semibold text-ink">{shortName(teacher.display_name)}</p>
                <p className="truncate text-xs text-ink-soft">{className ?? "Teacher"}</p>
              </div>
            </>
          ) : (
            <>
              <span aria-hidden className="size-9 rounded-full bg-brand-50 motion-safe:animate-pulse" />
              <div className="flex-1 space-y-1.5" aria-hidden>
                <span className="block h-3 w-24 rounded bg-brand-50" />
                <span className="block h-2.5 w-32 rounded bg-brand-50" />
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * Teacher app frame, matching the student area: airy canvas with a soft aurora wash, a floating
 * frosted-glass sidebar with a glowing active item. Desktop: the sidebar stays put while the page
 * scrolls. Phones: glass top bar and a navigation drawer (Escape closes it and returns focus to the
 * menu button).
 */
export function TeacherShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const { topicName, topicId } = useTeacherWorkspace();

  const closeDrawer = () => {
    setDrawerOpen(false);
    menuButton.current?.focus();
  };

  // Keep the page behind the drawer from scrolling.
  useEffect(() => {
    if (!drawerOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [drawerOpen]);

  return (
    <div className="font-teacher relative min-h-dvh w-full bg-canvas text-ink antialiased">
      <div aria-hidden className="aurora-light pointer-events-none fixed inset-0" />
      <a
        href="#teacher-main"
        className="sr-only z-50 rounded-full bg-brand-gradient shadow-glow px-4 py-2 text-sm text-white focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
      >
        Skip to content
      </a>

      <div className="relative mx-auto flex min-h-dvh max-w-[1680px] flex-col lg:flex-row">
        {/* Desktop sidebar */}
        <aside className="hidden w-[280px] shrink-0 p-3 lg:sticky lg:top-0 lg:block lg:h-dvh">
          <div className="glass flex h-full flex-col rounded-[24px] border border-white px-4 py-6 shadow-soft">
            <SidebarContent pathname={pathname} />
          </div>
        </aside>

        {/* Phone/tablet top bar */}
        <div className="glass sticky top-0 z-30 flex h-16 items-center justify-between border-b border-line px-4 lg:hidden">
          <Brand role="Teacher workspace" markClassName="size-9" />
          <button
            ref={menuButton}
            type="button"
            onClick={() => setDrawerOpen(true)}
            aria-expanded={drawerOpen}
            aria-controls="teacher-drawer"
            className={`grid size-10 place-items-center rounded-full bg-white text-ink ring-1 ring-line transition hover:bg-brand-50 ${focusRing}`}
          >
            <Menu className="size-5" aria-hidden />
            <span className="sr-only">Open navigation</span>
          </button>
        </div>

        <div className="min-w-0 flex-1">
          {/* Desktop top bar */}
          <div className="sticky top-3 z-20 mx-3 mt-3 hidden h-14 items-center justify-between rounded-2xl border border-white px-5 shadow-soft glass lg:flex">
            <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-sm text-ink-muted">
              <span>Teacher</span>
              <ChevronRight className="size-3.5 text-ink-soft" aria-hidden />
              <span className="font-semibold text-ink">{currentSection(pathname)}</span>
            </nav>
            <div className="flex items-center gap-3">
              <span className="hidden items-center gap-2 rounded-full border border-line bg-white px-3 py-1.5 text-[13px] font-medium text-ink-muted xl:inline-flex">
                <BookOpen className="size-4 text-brand-600" aria-hidden />
                Cambridge IGCSE · {topicName(topicId)}
              </span>
              <SamplePreviewToggle />
            </div>
          </div>

          <main id="teacher-main" className="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8 xl:px-10">
            {children}
          </main>
        </div>
      </div>

      {/* Mobile drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-40 lg:hidden" onKeyDown={(e) => e.key === "Escape" && closeDrawer()}>
          <button
            type="button"
            aria-label="Close navigation"
            tabIndex={-1}
            onClick={closeDrawer}
            className="absolute inset-0 bg-night/40 backdrop-blur-sm"
          />
          <div
            id="teacher-drawer"
            role="dialog"
            aria-modal="true"
            aria-label="Navigation"
            className="absolute inset-y-0 left-0 flex w-[86%] max-w-xs flex-col rounded-r-[24px] bg-white px-4 py-5 shadow-lift"
          >
            <div className="mb-3 flex items-center justify-between gap-2">
              <SamplePreviewToggle />
              <button
                type="button"
                onClick={closeDrawer}
                autoFocus
                className={`grid size-9 place-items-center rounded-full text-ink hover:bg-brand-50 ${focusRing}`}
              >
                <X className="size-5" aria-hidden />
                <span className="sr-only">Close navigation</span>
              </button>
            </div>
            <div className="min-h-0 flex-1">
              <SidebarContent pathname={pathname} onNavigate={() => setDrawerOpen(false)} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
