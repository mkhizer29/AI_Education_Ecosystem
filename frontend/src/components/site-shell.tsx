import type { ReactNode } from "react";

import { SiteHeader } from "@/components/site-header";

/**
 * Header + centred content + footer used by the public home page and the student area.
 * The teacher area (/teacher) has its own full-height workspace shell instead.
 */
export function SiteShell({ children }: { children: ReactNode }) {
  return (
    <>
      <SiteHeader />
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8">{children}</main>
      <footer className="border-t border-border px-4 py-4 text-center text-xs text-muted">
        FYP prototype v0.1 — Aiman · Khizer · Kabeer
      </footer>
    </>
  );
}
