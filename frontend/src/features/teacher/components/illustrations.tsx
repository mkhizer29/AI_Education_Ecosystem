import type { ReactNode } from "react";

import { ArtTile } from "@/components/brand-art";

/*
 * Teacher illustrations in the shared AI Learn language: flat brand "sticker tiles" (as in the
 * student area) arranged around simple shapes. Lightweight inline SVG/CSS; floating stops under
 * prefers-reduced-motion. Decorative only (aria-hidden), never data.
 */

/**
 * Hero art for the aurora dashboard banner: a lesson card (recording waveform + evidence
 * chips) surrounded by teaching stickers. Purely illustrative: no real numbers or content.
 */
export function TeacherHeroArt({ className = "" }: { className?: string }) {
  return (
    <div aria-hidden className={`relative h-48 w-72 ${className}`}>
      {/* Lesson card */}
      <div className="absolute top-8 left-10 w-48 rotate-[-4deg] rounded-2xl bg-white p-3.5 shadow-[0_18px_40px_-18px_rgb(0_0_0/0.55)]">
        <div className="flex items-center gap-2">
          <span className="grid size-7 place-items-center rounded-lg bg-brand-gradient">
            <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="#ffffff" strokeWidth="2.4" strokeLinecap="round">
              <path d="M6 12v0M9 9v6M12 6v12M15 9v6M18 11v2" />
            </svg>
          </span>
          <span className="space-y-1">
            <span className="block h-1.5 w-20 rounded-full bg-[#1a1638]/80" />
            <span className="block h-1.5 w-12 rounded-full bg-[#1a1638]/25" />
          </span>
        </div>
        <svg viewBox="0 0 160 30" className="mt-3 h-7 w-full">
          {[4, 10, 16, 8, 20, 26, 14, 22, 12, 18, 24, 10, 6, 16, 22, 12, 8, 18, 14, 6].map((h, i) => (
            <rect key={i} x={i * 8 + 1} y={15 - h / 2} width="4" height={h} rx="2" fill={i === 9 ? "#ec4899" : i < 9 ? "#9a82fd" : "#d9d1ff"} />
          ))}
        </svg>
        <div className="mt-2.5 flex gap-1.5">
          <span className="h-4 w-12 rounded-full bg-sun-200" />
          <span className="h-4 w-9 rounded-full bg-brand-100" />
          <span className="h-4 w-10 rounded-full bg-[#d4f0ff]" />
        </div>
      </div>
      <ArtTile kind="notebook" size={60} tilt={-10} className="absolute top-0 left-0" />
      <ArtTile kind="spark" size={52} tilt={8} delay={700} className="absolute top-0 right-6" />
      <ArtTile kind="chart" size={58} tilt={6} delay={1500} className="absolute right-0 bottom-2" />
      <ArtTile kind="checklist" size={48} tilt={-8} delay={2300} className="absolute bottom-0 left-16" />
    </div>
  );
}

/** Empty-state motif: the section icon on a soft lavender tile with two small stickers. */
export function EmptyArt({ icon, className = "" }: { icon: ReactNode; className?: string }) {
  return (
    <div aria-hidden className={`relative mx-auto h-24 w-32 ${className}`}>
      <span className="absolute top-3 left-1/2 grid size-16 -translate-x-1/2 place-items-center rounded-[20px] border border-brand-100 bg-gradient-to-br from-white to-brand-50 text-brand-600 shadow-soft [&_svg]:size-6">
        {icon}
      </span>
      <ArtTile kind="star" size={30} tilt={-12} float={false} className="absolute top-0 left-1" />
      <ArtTile kind="pencil" size={34} tilt={10} float={false} className="absolute right-0 bottom-1" />
    </div>
  );
}
