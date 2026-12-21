import {
  ArrowRight,
  AudioLines,
  BookOpenCheck,
  ChartColumn,
  Check,
  FileText,
  Languages,
  Lightbulb,
  Mic,
  PenLine,
  Presentation,
  Quote,
  Sparkles,
} from "lucide-react";
import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";

import { type ArtKind, ArtTile } from "@/components/brand-art";
import { Brand } from "@/components/brand";

/*
 * Public home page ("Aurora" brand: airy canvas, violet-indigo, warm gold, night hero panels).
 * Every claim here describes something the prototype actually does; the product previews are
 * illustrative mock-ups (aria-hidden), never real or invented data.
 */

const focus = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600";

function RoleButton({ href, children, tone }: { href: string; children: ReactNode; tone: "primary" | "light" }) {
  return (
    <Link
      href={href}
      className={`group shine inline-flex h-13 items-center gap-2 rounded-full px-7 text-[15px] font-bold transition motion-safe:hover:-translate-y-0.5 ${focus} ${
        tone === "primary"
          ? "bg-brand-gradient text-white shadow-glow hover:brightness-110"
          : "bg-white text-ink shadow-soft ring-1 ring-line hover:text-brand-700 hover:ring-brand-300"
      }`}
    >
      {children}
      <ArrowRight className="size-4 transition group-hover:translate-x-1" aria-hidden />
    </Link>
  );
}

function SiteNav() {
  return (
    <header className="sticky top-3 z-30 px-3">
      <nav
        aria-label="Main"
        className="glass mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 rounded-full border border-white px-3 pl-4 shadow-soft sm:px-4 sm:pl-5"
      >
        <Brand href="/" />
        <div className="flex items-center gap-1 sm:gap-2">
          <a href="#features" className={`hidden rounded-full px-3 py-2 text-sm font-medium text-ink-muted hover:text-ink md:inline ${focus}`}>
            Features
          </a>
          <a href="#how-it-works" className={`hidden rounded-full px-3 py-2 text-sm font-medium text-ink-muted hover:text-ink md:inline ${focus}`}>
            How it works
          </a>
          <Link href="/student" className={`rounded-full px-3 py-2 text-sm font-semibold text-ink hover:bg-brand-50 ${focus}`}>
            Student
          </Link>
          <Link
            href="/teacher"
            className={`rounded-full bg-brand-gradient px-4 py-2 text-sm font-semibold text-white shadow-glow transition hover:brightness-110 ${focus}`}
          >
            Teacher
          </Link>
        </div>
      </nav>
    </header>
  );
}

/** Illustrative mock-up of a tutoring session (example maths, no real data). */
function HeroArt() {
  return (
    <div aria-hidden className="relative mx-auto h-[440px] w-full max-w-[540px] select-none sm:h-[480px]">
      {/* Glow behind the window */}
      <div className="absolute inset-8 rounded-[40px] bg-gradient-to-br from-brand-400/40 via-pink-400/30 to-cyan-300/30 blur-3xl" />

      {/* Tutor window */}
      <div className="absolute top-6 left-0 w-[88%] overflow-hidden rounded-[24px] border border-white bg-white/90 shadow-lift backdrop-blur">
        <div className="flex items-center gap-2 border-b border-line px-4 py-3">
          <span className="flex gap-1.5">
            <span className="size-2.5 rounded-full bg-[#ff8a80]" />
            <span className="size-2.5 rounded-full bg-[#ffd56b]" />
            <span className="size-2.5 rounded-full bg-[#7ee2b8]" />
          </span>
          <span className="ml-2 text-xs font-semibold text-ink-soft">AI Tutor · Simultaneous equations</span>
        </div>
        <div className="space-y-3 p-4">
          {/* Student bubble */}
          <div className="flex justify-end">
            <p className="max-w-[78%] rounded-2xl rounded-br-md bg-brand-gradient px-3.5 py-2 text-[13px] font-medium text-white shadow-glow">
              Why do we add the two equations?
            </p>
          </div>
          {/* Tutor bubble */}
          <div className="flex gap-2.5">
            <span className="grid size-7 shrink-0 place-items-center rounded-full bg-gradient-to-br from-brand-400 to-pink-400 text-white">
              <Sparkles className="size-3.5" />
            </span>
            <div className="max-w-[85%] rounded-2xl rounded-tl-md bg-[#f4f2ff] px-3.5 py-2.5 text-[13px] leading-relaxed text-ink">
              Because <span className="font-semibold text-brand-700">+y</span> and <span className="font-semibold text-brand-700">−y</span> cancel out, leaving one unknown.
            </div>
          </div>
          {/* Whiteboard */}
          <div className="board-dots rounded-2xl border border-line bg-[#fbfaff] p-4">
            <div className="space-y-1.5 font-serif text-[17px] text-ink italic">
              <p className="hero-step" style={{ "--delay": "300ms" } as CSSProperties}>
                2x + y = 7
              </p>
              <p className="hero-step" style={{ "--delay": "900ms" } as CSSProperties}>
                x − y = 2
              </p>
              <p className="hero-step border-t border-dashed border-brand-200 pt-1.5" style={{ "--delay": "1500ms" } as CSSProperties}>
                3x = 9 <span className="ml-2 font-sans text-xs font-semibold text-pink-500 not-italic">add them</span>
              </p>
              <p className="hero-step font-bold text-brand-700" style={{ "--delay": "2100ms" } as CSSProperties}>
                x = 3
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Step check toast */}
      <div className="brand-float absolute right-0 bottom-24 flex items-center gap-2.5 rounded-2xl border border-white bg-white px-3.5 py-2.5 shadow-lift" style={{ "--delay": "400ms" } as CSSProperties}>
        <span className="grid size-8 place-items-center rounded-full bg-emerald-100 text-emerald-600">
          <Check className="size-4" strokeWidth={3} />
        </span>
        <span className="leading-tight">
          <span className="block text-[13px] font-bold text-ink">Step correct</span>
          <span className="block text-[11px] text-ink-soft">Now find y</span>
        </span>
      </div>

      {/* Voice chip */}
      <div className="brand-float absolute bottom-6 left-[12%] flex items-center gap-3 rounded-full border border-white bg-white px-4 py-2.5 shadow-lift" style={{ "--delay": "1400ms" } as CSSProperties}>
        <span className="grid size-8 place-items-center rounded-full bg-brand-gradient text-white">
          <Mic className="size-4" />
        </span>
        <span className="flex h-6 items-center gap-[3px]">
          {[8, 14, 20, 12, 22, 16, 10, 18, 24, 12, 8].map((h, i) => (
            <span key={i} className="voice-bar w-[3px] rounded-full bg-brand-400" style={{ height: h, "--delay": `${i * 90}ms` } as CSSProperties} />
          ))}
        </span>
      </div>

      {/* Hint card */}
      <div className="brand-float absolute top-0 right-2 w-44 rounded-2xl border border-sun-200 bg-sun-50 p-3 shadow-lift" style={{ "--delay": "800ms", "--tilt": "4deg" } as CSSProperties}>
        <p className="flex items-center gap-1.5 text-[11px] font-bold tracking-wide text-sun-800 uppercase">
          <Lightbulb className="size-3.5" /> Hint
        </p>
        <p className="mt-1 text-[12px] leading-snug text-sun-950">Substitute x = 3 back into either equation.</p>
      </div>
    </div>
  );
}

const HIGHLIGHTS = [
  { icon: <BookOpenCheck className="size-4" />, text: "Cambridge IGCSE Mathematics" },
  { icon: <Mic className="size-4" />, text: "Voice in, voice out" },
  { icon: <Languages className="size-4" />, text: "English & Roman Urdu transcripts" },
  { icon: <PenLine className="size-4" />, text: "Every step checked" },
  { icon: <Quote className="size-4" />, text: "Answers linked to lesson moments" },
  { icon: <Sparkles className="size-4" />, text: "No sign-up needed" },
];

function HighlightStrip() {
  const row = (hidden: boolean) => (
    <ul aria-hidden={hidden || undefined} className="flex shrink-0 items-center gap-3 pr-3">
      {HIGHLIGHTS.map((h) => (
        <li key={h.text} className="inline-flex items-center gap-2 rounded-full border border-line bg-white px-4 py-2 text-sm font-medium whitespace-nowrap text-ink-muted shadow-soft">
          <span className="text-brand-600">{h.icon}</span>
          {h.text}
        </li>
      ))}
    </ul>
  );
  return (
    <div className="marquee relative flex overflow-hidden py-2 [mask-image:linear-gradient(90deg,transparent,#000_10%,#000_90%,transparent)]">
      <div className="marquee-track flex">
        {row(false)}
        {row(true)}
      </div>
    </div>
  );
}

/* ---------- Bento features ---------- */

function BentoCard({
  className = "",
  eyebrow,
  title,
  text,
  children,
  dark = false,
}: {
  className?: string;
  eyebrow: string;
  title: string;
  text: string;
  children?: ReactNode;
  dark?: boolean;
}) {
  return (
    <article
      className={`reveal card-hover group relative flex flex-col overflow-hidden rounded-[28px] p-7 ${
        dark ? "aurora shadow-lift" : "border border-line bg-white shadow-soft"
      } ${className}`}
    >
      <p className={`text-[11px] font-bold tracking-[0.14em] uppercase ${dark ? "text-sun-300" : "text-brand-600"}`}>{eyebrow}</p>
      <h3 className={`mt-2 font-display text-xl font-extrabold tracking-tight ${dark ? "text-white" : "text-ink"}`}>{title}</h3>
      <p className={`mt-1.5 text-sm leading-relaxed ${dark ? "text-white/70" : "text-ink-muted"}`}>{text}</p>
      {children && <div aria-hidden className="mt-6 flex-1">{children}</div>}
    </article>
  );
}

function Features() {
  return (
    <section id="features" aria-labelledby="features-heading" className="scroll-mt-24 mx-auto max-w-6xl px-4 py-20 sm:px-6">
      <div className="reveal mx-auto max-w-2xl text-center">
        <p className="inline-flex items-center gap-2 rounded-full bg-brand-50 px-3 py-1 text-[11px] font-bold tracking-[0.14em] text-brand-700 uppercase ring-1 ring-brand-100">
          Everything in one place
        </p>
        <h2 id="features-heading" className="mt-4 font-display text-4xl font-extrabold tracking-tight text-ink sm:text-5xl">
          Built for the way <span className="text-gradient">you learn.</span>
        </h2>
        <p className="mt-4 text-[17px] leading-relaxed text-ink-muted">
          An AI tutor that explains, a whiteboard that shows the working, and practice that checks every step.
        </p>
      </div>

      <div className="mt-14 grid gap-5 md:grid-cols-6">
        <BentoCard
          className="md:col-span-4"
          eyebrow="AI tutor"
          title="Explanations that meet you where you are"
          text="A patient tutor explains each topic step by step and answers your follow-ups, by text or by voice."
        >
          <div className="space-y-2.5">
            <div className="flex justify-end">
              <span className="rounded-2xl rounded-br-md bg-brand-gradient px-3.5 py-2 text-[13px] font-medium text-white">Can you show me another way?</span>
            </div>
            <div className="flex gap-2">
              <span className="grid size-7 shrink-0 place-items-center rounded-full bg-gradient-to-br from-brand-400 to-pink-400 text-white">
                <Sparkles className="size-3.5" />
              </span>
              <span className="rounded-2xl rounded-tl-md bg-[#f4f2ff] px-3.5 py-2 text-[13px] text-ink">
                Sure! Let&apos;s make the <b className="text-brand-700">y</b> terms match first, then subtract…
              </span>
            </div>
          </div>
        </BentoCard>

        <BentoCard className="md:col-span-2" eyebrow="Voice" title="Just ask out loud" text="Speak your question and hear the reply read back.">
          <div className="flex h-full items-center justify-center">
            <div className="relative grid size-24 place-items-center">
              <span className="absolute inset-0 rounded-full bg-brand-400/25 motion-safe:animate-ping" />
              <span className="absolute inset-3 rounded-full bg-brand-400/30" />
              <span className="relative grid size-14 place-items-center rounded-full bg-brand-gradient text-white shadow-glow">
                <Mic className="size-6" />
              </span>
            </div>
          </div>
        </BentoCard>

        <BentoCard className="md:col-span-2" eyebrow="Whiteboard" title="Watch the working appear" text="Steps, graphs and your own notes on one board.">
          <div className="board-dots grid h-full min-h-28 place-items-center rounded-2xl border border-line bg-[#fbfaff]">
            <svg viewBox="0 0 160 90" className="h-24 w-full">
              <path d="M10 80 L150 10" stroke="#7c5cf8" strokeWidth="3" strokeLinecap="round" />
              <path d="M10 20 L150 75" stroke="#ec4899" strokeWidth="3" strokeLinecap="round" />
              <circle cx="78" cy="46" r="6" fill="#ffcb4d" stroke="#1a1638" strokeWidth="2" />
            </svg>
          </div>
        </BentoCard>

        <BentoCard className="md:col-span-4" eyebrow="Exam practice" title="Every step checked, with hints when you're stuck" text="Original exam-style questions. Work line by line and get instant feedback.">
          <div className="grid gap-2 sm:grid-cols-3">
            {[
              { t: "2x + y = 7", s: "ok" },
              { t: "3x = 9", s: "ok" },
              { t: "y = 3", s: "hint" },
            ].map((r) => (
              <div key={r.t} className={`flex items-center justify-between rounded-xl border px-3 py-2.5 font-serif text-[15px] italic ${r.s === "ok" ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-sun-200 bg-sun-50 text-sun-950"}`}>
                {r.t}
                {r.s === "ok" ? <Check className="size-4 text-emerald-600" strokeWidth={3} /> : <Lightbulb className="size-4 text-sun-600" />}
              </div>
            ))}
          </div>
        </BentoCard>

        <BentoCard className="md:col-span-3" dark eyebrow="For teachers" title="Your lessons, transcribed and summarised" text="Upload a recording for a timestamped transcript (also in English and Roman Urdu), a summary and teaching feedback.">
          <div className="space-y-2">
            {["00:42  Today we'll eliminate one variable…", "03:15  Multiply the second equation by 2…", "07:58  Check by substituting back…"].map((l, i) => (
              <div key={l} className="flex items-center gap-3 rounded-xl bg-white/[0.07] px-3 py-2 text-[12px] text-white/85 ring-1 ring-white/10" style={{ opacity: 1 - i * 0.18 }}>
                <span className="font-mono text-sun-300">{l.slice(0, 5)}</span>
                <span className="truncate">{l.slice(7)}</span>
              </div>
            ))}
          </div>
        </BentoCard>

        <BentoCard className="md:col-span-3" eyebrow="Virtual TA & insights" title="Answers with receipts, mistakes by concept" text="Ask about your own lessons and jump to the exact moment. See where the class struggles and assign targeted revision.">
          <div className="flex h-full items-end gap-2.5">
            {[38, 64, 46, 82, 54, 30].map((h, i) => (
              <span key={i} className="flex-1 rounded-t-lg bg-gradient-to-t from-brand-500 to-pink-400 transition-all duration-500 group-hover:opacity-100" style={{ height: h, opacity: 0.55 + i * 0.07 }} />
            ))}
          </div>
        </BentoCard>
      </div>
    </section>
  );
}

/* ---------- Roles ---------- */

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
              tone === "light" ? "bg-gradient-to-br from-brand-50 to-brand-100 text-brand-700 ring-1 ring-brand-100" : "bg-white/10 text-sun-300 ring-1 ring-white/15"
            }`}
          >
            {f.icon}
          </span>
          <span>
            <span className={`block font-bold ${tone === "light" ? "text-ink" : "text-white"}`}>{f.title}</span>
            <span className={`mt-0.5 block text-sm leading-relaxed ${tone === "light" ? "text-ink-muted" : "text-white/70"}`}>{f.text}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function Roles() {
  return (
    <section aria-labelledby="roles-heading" className="mx-auto max-w-6xl px-4 pb-20 sm:px-6">
      <h2 id="roles-heading" className="sr-only">
        Two workspaces
      </h2>
      <div className="grid gap-5 lg:grid-cols-2">
        <article className="reveal card-hover flex flex-col rounded-[28px] border border-line bg-white p-7 shadow-soft sm:p-9">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="text-[11px] font-bold tracking-[0.14em] text-brand-600 uppercase">For students</p>
              <h3 className="mt-2 font-display text-2xl font-extrabold tracking-tight">Understand it, then prove it.</h3>
            </div>
            <ArtTile kind="cap" size={56} tilt={6} />
          </div>
          <FeatureList items={STUDENT_FEATURES} tone="light" />
          <div className="mt-auto pt-8">
            <RoleButton href="/student" tone="primary">
              Enter the student workspace
            </RoleButton>
          </div>
        </article>

        <article className="reveal card-hover aurora flex flex-col rounded-[28px] p-7 shadow-lift sm:p-9">
          <div className="relative flex items-start justify-between gap-4">
            <div>
              <p className="text-[11px] font-bold tracking-[0.14em] text-sun-300 uppercase">For teachers</p>
              <h3 className="mt-2 font-display text-2xl font-extrabold tracking-tight text-white">See what you taught — and what to revise.</h3>
            </div>
            <ArtTile kind="board" size={56} tilt={-6} delay={600} />
          </div>
          <FeatureList items={TEACHER_FEATURES} tone="dark" />
          <div className="mt-auto pt-8">
            <Link
              href="/teacher"
              className="group shine inline-flex h-13 items-center gap-2 rounded-full bg-sun-300 px-7 text-[15px] font-bold text-brand-950 shadow-[0_10px_24px_-10px_rgb(255_182_39/0.75)] transition hover:bg-sun-200 motion-safe:hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sun-300"
            >
              Enter the teacher workspace <ArrowRight className="size-4 transition group-hover:translate-x-1" aria-hidden />
            </Link>
          </div>
        </article>
      </div>
    </section>
  );
}

/* ---------- How it works ---------- */

const STEPS: { art: ArtKind; title: string; text: string }[] = [
  { art: "chat", title: "Learn", text: "Students work through a topic with the AI tutor and the whiteboard." },
  { art: "pencil", title: "Practise", text: "Exam-style questions check each step and offer hints." },
  { art: "chart", title: "Understand", text: "Mistakes are grouped by concept, so teachers see where the class struggles." },
  { art: "checklist", title: "Improve", text: "Teachers assign targeted revision; finished work shows up on their dashboard." },
];

function HowItWorks() {
  return (
    <section id="how-it-works" aria-labelledby="how-heading" className="relative scroll-mt-24 overflow-hidden border-y border-line bg-paper">
      <div aria-hidden className="aurora-light pointer-events-none absolute inset-0" />
      <div className="relative mx-auto max-w-6xl px-4 py-24 sm:px-6">
        <div className="reveal max-w-2xl">
          <p className="inline-flex items-center gap-2 rounded-full bg-brand-50 px-3 py-1 text-[11px] font-bold tracking-[0.14em] text-brand-700 uppercase ring-1 ring-brand-100">
            How it works
          </p>
          <h2 id="how-heading" className="mt-4 font-display text-4xl font-extrabold tracking-tight text-ink sm:text-5xl">
            Practice that <span className="text-gradient">informs teaching.</span>
          </h2>
          <p className="mt-4 text-[17px] leading-relaxed text-ink-muted">
            What students do in practice becomes evidence their teacher can act on — and the revision they set flows back to the student.
          </p>
        </div>
        <ol className="relative mt-14 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          <span aria-hidden className="absolute top-[52px] right-[12%] left-[12%] hidden h-0.5 rounded-full bg-gradient-to-r from-brand-300 via-pink-300 to-sun-300 lg:block" />
          {STEPS.map((step, i) => (
            <li key={step.title} className="reveal card-hover relative rounded-[24px] border border-line bg-white p-6 shadow-soft" style={{ "--delay": `${i * 80}ms` } as CSSProperties}>
              <div className="flex items-center justify-between">
                <ArtTile kind={step.art} size={56} tilt={i % 2 ? 6 : -6} delay={i * 500} />
                <span className="font-display text-4xl font-extrabold text-brand-100">0{i + 1}</span>
              </div>
              <h3 className="mt-4 font-display text-lg font-extrabold">{step.title}</h3>
              <p className="mt-1 text-sm leading-relaxed text-ink-muted">{step.text}</p>
            </li>
          ))}
        </ol>
        <p className="reveal mt-10 flex items-start gap-3 rounded-2xl border border-line bg-white/80 p-4 text-sm text-ink-muted shadow-soft backdrop-blur">
          <BookOpenCheck className="mt-0.5 size-5 shrink-0 text-brand-600" aria-hidden />
          Teachers can also upload a lesson recording to get a transcript, a summary, evidence-linked teaching feedback and a Virtual TA that
          answers from the lesson itself.
        </p>
      </div>
    </section>
  );
}

export default function Home() {
  return (
    <div className="font-brand relative min-h-dvh overflow-x-clip bg-canvas text-ink">
      <SiteNav />

      <main>
        {/* Hero */}
        <section className="relative -mt-19 overflow-hidden pt-19">
          <div aria-hidden className="aurora-light pointer-events-none absolute inset-0" />
          <div aria-hidden className="hero-grid pointer-events-none absolute inset-0" />
          <div className="relative mx-auto grid max-w-6xl items-center gap-12 px-4 pt-14 pb-14 sm:px-6 lg:grid-cols-[1.05fr_1fr] lg:pt-24 lg:pb-20">
            <div className="brand-rise">
              <p className="inline-flex items-center gap-2 rounded-full border border-white bg-white/80 py-1 pr-3 pl-1 text-xs font-semibold text-ink-muted shadow-soft backdrop-blur">
                <span className="rounded-full bg-brand-gradient px-2 py-0.5 text-[10px] font-bold tracking-wide text-white uppercase">New</span>
                Your AI tutor and teaching assistant
              </p>
              <h1 className="mt-6 font-display text-[44px] leading-[1.02] font-extrabold tracking-[-0.035em] text-ink sm:text-[64px]">
                Learning that <span className="text-gradient">finally clicks.</span>
              </h1>
              <p className="mt-6 max-w-lg text-lg leading-relaxed text-ink-muted">
                An AI tutor that explains every step, practice that checks your working, and a teaching assistant that turns lessons into
                insight — all in one place.
              </p>
              <div className="mt-9 flex flex-wrap gap-3">
                <RoleButton href="/student" tone="primary">
                  I&apos;m a Student
                </RoleButton>
                <RoleButton href="/teacher" tone="light">
                  I&apos;m a Teacher
                </RoleButton>
              </div>
              <p className="mt-5 flex items-center gap-2 text-[13px] text-ink-soft">
                <Check className="size-4 text-emerald-500" strokeWidth={3} aria-hidden />
                No sign-up in this prototype — pick a workspace to explore.
              </p>
            </div>
            <div className="brand-rise" style={{ "--delay": "140ms" } as CSSProperties}>
              <HeroArt />
            </div>
          </div>
          <div className="relative mx-auto max-w-6xl px-4 pb-6 sm:px-6">
            <HighlightStrip />
          </div>
        </section>

        <Features />
        <Roles />
        <HowItWorks />

        {/* Closing CTA */}
        <section className="mx-auto max-w-6xl px-4 py-24 sm:px-6">
          <div className="reveal aurora rounded-[36px] px-6 py-16 text-center shadow-lift sm:px-12">
            <div className="relative">
              <div className="flex justify-center gap-3" aria-hidden>
                <ArtTile kind="spark" size={48} tilt={-8} />
                <ArtTile kind="book" size={48} tilt={6} delay={700} />
                <ArtTile kind="bulb" size={48} tilt={-4} delay={1400} />
              </div>
              <h2 className="mt-6 font-display text-4xl font-extrabold tracking-tight text-white sm:text-5xl">
                Ready when <span className="text-gradient-light">you are.</span>
              </h2>
              <p className="mx-auto mt-4 max-w-md text-[17px] text-white/75">Choose a workspace and start exploring.</p>
              <div className="mt-9 flex flex-wrap justify-center gap-3">
                <Link
                  href="/student"
                  className="shine inline-flex h-13 items-center gap-2 rounded-full bg-white px-7 text-[15px] font-bold text-brand-800 transition hover:bg-brand-50 motion-safe:hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sun-300"
                >
                  I&apos;m a Student
                </Link>
                <Link
                  href="/teacher"
                  className="shine inline-flex h-13 items-center gap-2 rounded-full bg-sun-300 px-7 text-[15px] font-bold text-brand-950 transition hover:bg-sun-200 motion-safe:hover:-translate-y-0.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sun-300"
                >
                  I&apos;m a Teacher
                </Link>
              </div>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-line bg-white/60">
        <div className="mx-auto flex max-w-6xl flex-col items-start justify-between gap-4 px-4 py-8 text-sm text-ink-muted sm:flex-row sm:items-center sm:px-6">
          <div className="flex items-center gap-3">
            <Brand href={null} markClassName="size-8" />
            <span className="hidden text-ink-soft sm:inline">·</span>
            <span>AI Education Ecosystem — a final-year project prototype.</span>
          </div>
          <div className="flex gap-4">
            <Link href="/student" className={`rounded font-medium hover:text-ink ${focus}`}>
              Student workspace
            </Link>
            <Link href="/teacher" className={`rounded font-medium hover:text-ink ${focus}`}>
              Teacher workspace
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
