import {
  ArrowRight,
  AudioLines,
  BookOpenCheck,
  ChartColumn,
  FileText,
  Mic,
  PenLine,
  Presentation,
  Sparkles,
} from "lucide-react";
import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";

import { type ArtKind, ArtTile } from "@/components/brand-art";
import { Brand } from "@/components/brand";

/*
 * Public home page. Light, warm brand (cream canvas, forest teal, sunny yellow). Every claim here
 * describes something the prototype actually does; illustrations are abstract, never fake data.
 */

const focus = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600";

function RoleButton({ href, children, tone }: { href: string; children: ReactNode; tone: "forest" | "sun" }) {
  return (
    <Link
      href={href}
      className={`group inline-flex h-12 items-center gap-2 rounded-full px-6 text-[15px] font-semibold transition motion-safe:hover:-translate-y-px ${focus} ${
        tone === "forest"
          ? "bg-brand-900 text-white shadow-[0_12px_24px_-12px_rgb(15_59_56/0.9)] hover:bg-brand-800"
          : "bg-yellow-300 text-teal-950 shadow-[0_12px_24px_-12px_rgb(202_138_4/0.8)] hover:bg-yellow-200"
      }`}
    >
      {children}
      <ArrowRight className="size-4 transition group-hover:translate-x-0.5" aria-hidden />
    </Link>
  );
}

function SiteNav() {
  return (
    <header className="sticky top-0 z-30 border-b border-line/70 bg-canvas/90 backdrop-blur">
      <nav aria-label="Main" className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
        <Brand href="/" />
        <div className="flex items-center gap-1 sm:gap-2">
          <a href="#how-it-works" className={`hidden rounded-full px-3 py-2 text-sm text-ink-muted hover:text-ink md:inline ${focus}`}>
            How it works
          </a>
          <Link href="/student" className={`rounded-full px-3 py-2 text-sm font-medium text-ink hover:bg-white ${focus}`}>
            Student
          </Link>
          <Link
            href="/teacher"
            className={`rounded-full bg-brand-900 px-4 py-2 text-sm font-medium text-white hover:bg-brand-800 ${focus}`}
          >
            Teacher
          </Link>
        </div>
      </nav>
    </header>
  );
}

/** Abstract preview of the two workspaces (shapes only: no real or fake data). */
function HeroArt() {
  return (
    <div aria-hidden className="relative mx-auto h-[360px] w-full max-w-[520px] sm:h-[420px]">
      {/* Student window */}
      <div className="absolute top-6 left-0 w-[78%] rotate-[-3deg] overflow-hidden rounded-[22px] border border-line bg-white shadow-lift">
        <div className="flex">
          <div className="w-14 shrink-0 space-y-2 bg-[#0f3b38] p-3">
            <span className="block size-7 rounded-lg bg-yellow-300" />
            <span className="block h-2 rounded-full bg-yellow-300/90" />
            <span className="block h-2 rounded-full bg-white/25" />
            <span className="block h-2 rounded-full bg-white/25" />
          </div>
          <div className="flex-1 space-y-3 p-4">
            <span className="block h-2.5 w-24 rounded-full bg-[#12302b]/75" />
            <div className="rounded-xl bg-[#f7f5ef] p-3">
              <p className="font-serif text-[15px] text-[#12302b] italic">2x + y = 7</p>
              <p className="mt-1 font-serif text-[15px] text-[#12302b] italic">x − y = 2</p>
              <span className="mt-2 block h-1.5 w-16 rounded-full bg-yellow-300" />
            </div>
            <div className="flex justify-end">
              <span className="block h-7 w-32 rounded-2xl rounded-br-md bg-teal-600" />
            </div>
            <div className="space-y-1.5 rounded-2xl rounded-bl-md bg-[#e0ece5] p-2.5">
              <span className="block h-1.5 w-40 rounded-full bg-[#12302b]/30" />
              <span className="block h-1.5 w-28 rounded-full bg-[#12302b]/30" />
            </div>
          </div>
        </div>
      </div>
      {/* Teacher window */}
      <div className="absolute right-0 bottom-4 w-[66%] rotate-[3deg] overflow-hidden rounded-[22px] border border-line bg-white shadow-lift">
        <div className="flex items-center gap-2 border-b border-line bg-[#fbfaf6] px-4 py-3">
          <span className="grid size-7 place-items-center rounded-lg bg-[#0f3b38]">
            <AudioLines className="size-4 text-yellow-300" />
          </span>
          <span className="block h-2.5 w-24 rounded-full bg-[#12302b]/70" />
        </div>
        <div className="space-y-3 p-4">
          <svg viewBox="0 0 200 34" className="h-8 w-full">
            {[6, 14, 22, 12, 26, 30, 18, 24, 10, 20, 28, 14, 8, 18, 26, 12, 6, 16, 22, 10, 14, 24, 8, 18, 12].map((h, i) => (
              <rect key={i} x={i * 8 + 1} y={17 - h / 2} width="4" height={h} rx="2" fill={i === 10 ? "#ca8a04" : "#9cc6b6"} />
            ))}
          </svg>
          <div className="flex flex-wrap gap-1.5">
            <span className="h-5 w-16 rounded-full bg-yellow-200" />
            <span className="h-5 w-12 rounded-full bg-[#e0ece5]" />
            <span className="h-5 w-14 rounded-full bg-[#e0ece5]" />
          </div>
          <div className="space-y-1.5">
            <span className="block h-1.5 w-full rounded-full bg-[#12302b]/15" />
            <span className="block h-1.5 w-4/5 rounded-full bg-[#12302b]/15" />
          </div>
        </div>
      </div>
      <ArtTile kind="bulb" size={64} tilt={-10} className="absolute -top-2 right-[18%]" />
      <ArtTile kind="pencil" size={54} tilt={8} delay={900} className="absolute bottom-0 left-[8%]" />
      <ArtTile kind="star" size={40} tilt={-12} delay={1700} className="absolute top-[46%] right-0" />
    </div>
  );
}

type Feature = { icon: ReactNode; title: string; text: string };

const STUDENT_FEATURES: Feature[] = [
  { icon: <Sparkles className="size-5" />, title: "AI explanations", text: "A patient tutor that explains each topic step by step and answers follow-ups." },
  { icon: <Presentation className="size-5" />, title: "Interactive whiteboard", text: "Watch the working appear, explore graphs, and add your own notes." },
  { icon: <Mic className="size-5" />, title: "Voice learning", text: "Ask out loud and have replies read back to you." },
  { icon: <PenLine className="size-5" />, title: "Exam practice", text: "Every step of your working is checked, with hints when you're stuck." },
];

const TEACHER_FEATURES: Feature[] = [
  { icon: <AudioLines className="size-5" />, title: "Lesson recordings", text: "Upload a lesson and track its processing." },
  { icon: <FileText className="size-5" />, title: "Transcripts and summaries", text: "Timestamped transcripts, also in English and Roman Urdu, with lesson summaries." },
  { icon: <Sparkles className="size-5" />, title: "Virtual TA", text: "Ask about your own lessons; every answer links to the moment it came from." },
  { icon: <ChartColumn className="size-5" />, title: "Insights and revision", text: "See mistakes grouped by concept and assign targeted practice." },
];

function FeatureList({ items, tone }: { items: Feature[]; tone: "light" | "dark" }) {
  return (
    <ul className="mt-7 grid gap-5 sm:grid-cols-2">
      {items.map((f) => (
        <li key={f.title} className="flex gap-3">
          <span
            aria-hidden
            className={`grid size-10 shrink-0 place-items-center rounded-xl ${
              tone === "light" ? "bg-brand-50 text-brand-700 ring-1 ring-brand-100" : "bg-white/10 text-yellow-300 ring-1 ring-white/10"
            }`}
          >
            {f.icon}
          </span>
          <span>
            <span className={`block font-semibold ${tone === "light" ? "text-ink" : "text-white"}`}>{f.title}</span>
            <span className={`mt-0.5 block text-sm leading-relaxed ${tone === "light" ? "text-ink-muted" : "text-teal-50/70"}`}>
              {f.text}
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}

const STEPS: { art: ArtKind; title: string; text: string }[] = [
  { art: "chat", title: "Learn", text: "Students work through a topic with the AI tutor and the whiteboard." },
  { art: "pencil", title: "Practise", text: "Exam-style questions check each step and offer hints." },
  { art: "chart", title: "Understand", text: "Mistakes are grouped by concept, so teachers see where the class struggles." },
  { art: "checklist", title: "Improve", text: "Teachers assign targeted revision; finished work shows up on their dashboard." },
];

export default function Home() {
  return (
    <div className="font-brand min-h-dvh bg-canvas text-ink">
      <SiteNav />

      <main>
        {/* Hero */}
        <section className="relative overflow-hidden">
          <div aria-hidden className="pointer-events-none absolute -top-32 -right-24 size-[28rem] rounded-full bg-yellow-200/40 blur-3xl" />
          <div aria-hidden className="pointer-events-none absolute -bottom-40 -left-24 size-[26rem] rounded-full bg-teal-200/30 blur-3xl" />
          <div className="relative mx-auto grid max-w-6xl items-center gap-10 px-4 pt-12 pb-16 sm:px-6 lg:grid-cols-[1.05fr_1fr] lg:pt-20 lg:pb-24">
            <div className="brand-rise">
              <p className="inline-flex items-center gap-2 rounded-full border border-line bg-white px-3 py-1 text-xs font-medium text-ink-muted">
                <span className="size-1.5 rounded-full bg-yellow-400" aria-hidden />
                AI Education Ecosystem
              </p>
              <h1 className="mt-5 text-[40px] leading-[1.05] font-semibold tracking-tight text-brand-900 sm:text-[56px]">
                Learning, made a little{" "}
                <span className="relative whitespace-nowrap">
                  <span className="relative z-10">smarter.</span>
                  <span aria-hidden className="absolute inset-x-0 bottom-1 -z-0 h-3 rounded-full bg-yellow-300/80 sm:bottom-2 sm:h-4" />
                </span>
              </h1>
              <p className="mt-5 max-w-lg text-lg leading-relaxed text-ink-muted">
                Your AI-powered space to learn, practise and teach — all in one place.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <RoleButton href="/student" tone="forest">
                  I&apos;m a Student
                </RoleButton>
                <RoleButton href="/teacher" tone="sun">
                  I&apos;m a Teacher
                </RoleButton>
              </div>
              <p className="mt-4 text-[13px] text-ink-soft">No sign-up in this prototype — pick a workspace to explore.</p>
            </div>
            <div className="brand-rise" style={{ "--delay": "120ms" } as CSSProperties}>
              <HeroArt />
            </div>
          </div>
        </section>

        {/* Roles */}
        <section aria-labelledby="roles-heading" className="mx-auto max-w-6xl px-4 pb-20 sm:px-6">
          <h2 id="roles-heading" className="sr-only">
            Two workspaces
          </h2>
          <div className="grid gap-5 lg:grid-cols-2">
            <article className="flex flex-col rounded-[28px] border border-line bg-white p-7 shadow-soft sm:p-9">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-xs font-semibold tracking-[0.12em] text-brand-600 uppercase">For students</p>
                  <h3 className="mt-2 text-2xl font-semibold tracking-tight">Understand it, then prove it.</h3>
                </div>
                <ArtTile kind="cap" size={56} tilt={6} float={false} />
              </div>
              <FeatureList items={STUDENT_FEATURES} tone="light" />
              <div className="mt-auto pt-8">
                <Link
                  href="/student"
                  className={`inline-flex items-center gap-2 rounded-full text-sm font-semibold text-brand-700 hover:text-brand-900 ${focus}`}
                >
                  Enter the student workspace <ArrowRight className="size-4" aria-hidden />
                </Link>
              </div>
            </article>

            <article className="relative flex flex-col overflow-hidden rounded-[28px] bg-brand-900 p-7 text-teal-50 sm:p-9">
              <div aria-hidden className="pointer-events-none absolute -top-16 -right-16 size-56 rounded-full bg-yellow-300/20 blur-3xl" />
              <div className="relative flex items-start justify-between gap-4">
                <div>
                  <p className="text-xs font-semibold tracking-[0.12em] text-yellow-300 uppercase">For teachers</p>
                  <h3 className="mt-2 text-2xl font-semibold tracking-tight text-white">See what you taught — and what to revise.</h3>
                </div>
                <ArtTile kind="board" size={56} tilt={-6} float={false} />
              </div>
              <div className="relative">
                <FeatureList items={TEACHER_FEATURES} tone="dark" />
              </div>
              <div className="relative mt-auto pt-8">
                <Link
                  href="/teacher"
                  className="inline-flex items-center gap-2 rounded-full bg-yellow-300 px-5 py-2.5 text-sm font-semibold text-teal-950 transition hover:bg-yellow-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-yellow-300"
                >
                  Enter the teacher workspace <ArrowRight className="size-4" aria-hidden />
                </Link>
              </div>
            </article>
          </div>
        </section>

        {/* How it works */}
        <section id="how-it-works" aria-labelledby="how-heading" className="scroll-mt-20 border-y border-line bg-paper">
          <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
            <div className="max-w-2xl">
              <p className="text-xs font-semibold tracking-[0.12em] text-brand-600 uppercase">How it works</p>
              <h2 id="how-heading" className="mt-2 text-3xl font-semibold tracking-tight text-brand-900 sm:text-4xl">
                Practice that informs teaching.
              </h2>
              <p className="mt-3 text-[15px] leading-relaxed text-ink-muted">
                What students do in practice becomes evidence their teacher can act on — and the revision they set flows back
                to the student.
              </p>
            </div>
            <ol className="mt-12 grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
              {STEPS.map((step, i) => (
                <li key={step.title} className="relative">
                  {i < STEPS.length - 1 && (
                    <span aria-hidden className="absolute top-7 left-20 hidden h-px w-[calc(100%-4rem)] border-t-2 border-dashed border-brand-200 lg:block" />
                  )}
                  <ArtTile kind={step.art} size={56} tilt={i % 2 ? 6 : -6} float={false} />
                  <p className="mt-4 text-xs font-semibold text-brand-600">Step {i + 1}</p>
                  <h3 className="mt-1 text-lg font-semibold">{step.title}</h3>
                  <p className="mt-1 text-sm leading-relaxed text-ink-muted">{step.text}</p>
                </li>
              ))}
            </ol>
            <p className="mt-12 flex items-start gap-3 rounded-2xl border border-line bg-white p-4 text-sm text-ink-muted">
              <BookOpenCheck className="mt-0.5 size-5 shrink-0 text-brand-600" aria-hidden />
              Teachers can also upload a lesson recording to get a transcript, a summary, evidence-linked teaching feedback and
              a Virtual TA that answers from the lesson itself.
            </p>
          </div>
        </section>

        {/* Closing CTA */}
        <section className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
          <div className="relative overflow-hidden rounded-[32px] bg-brand-900 px-6 py-12 text-center sm:px-12">
            <div aria-hidden className="pointer-events-none absolute -bottom-24 -left-10 size-72 rounded-full bg-teal-400/20 blur-3xl" />
            <div aria-hidden className="pointer-events-none absolute -top-24 -right-10 size-72 rounded-full bg-yellow-300/20 blur-3xl" />
            <div className="relative">
              <div className="flex justify-center gap-3" aria-hidden>
                <ArtTile kind="spark" size={44} tilt={-8} float={false} />
                <ArtTile kind="book" size={44} tilt={6} float={false} />
              </div>
              <h2 className="mt-5 text-3xl font-semibold tracking-tight text-white sm:text-4xl">Ready when you are.</h2>
              <p className="mx-auto mt-3 max-w-md text-teal-50/75">Choose a workspace and start exploring.</p>
              <div className="mt-8 flex flex-wrap justify-center gap-3">
                <Link
                  href="/student"
                  className="inline-flex h-12 items-center gap-2 rounded-full bg-white px-6 text-[15px] font-semibold text-brand-900 transition hover:bg-teal-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-yellow-300"
                >
                  I&apos;m a Student
                </Link>
                <Link
                  href="/teacher"
                  className="inline-flex h-12 items-center gap-2 rounded-full bg-yellow-300 px-6 text-[15px] font-semibold text-teal-950 transition hover:bg-yellow-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-yellow-300"
                >
                  I&apos;m a Teacher
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-4 px-4 py-8 text-sm text-ink-muted sm:flex-row sm:items-center sm:px-6">
          <div className="flex items-center gap-3">
            <Brand href={null} markClassName="size-8" />
            <span className="hidden text-ink-soft sm:inline">·</span>
            <span>AI Education Ecosystem — a final-year project prototype.</span>
          </div>
          <div className="flex gap-4">
            <Link href="/student" className={`rounded hover:text-ink ${focus}`}>
              Student workspace
            </Link>
            <Link href="/teacher" className={`rounded hover:text-ink ${focus}`}>
              Teacher workspace
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
