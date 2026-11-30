import Link from "next/link";
import type { ReactNode } from "react";

import { Brand } from "@/components/brand";

/*
 * Public home page: what the prototype does, how a lesson runs, and the two ways in.
 * Every claim describes something the prototype actually does. No sign-up: pick a workspace.
 */

const focus = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";

export default function Home() {
  return (
    <div className="min-h-dvh bg-[var(--background)] text-ink">
      <header className="border-b border-line bg-white">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-5 py-3.5">
          <Brand href={null} />
          <nav aria-label="Workspaces" className="flex items-center gap-5 text-[15px]">
            <Link href="/student" className={`text-ink-muted hover:text-ink ${focus}`}>
              Student
            </Link>
            <Link href="/teacher" className={`text-ink-muted hover:text-ink ${focus}`}>
              Teacher
            </Link>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-5xl px-5">
        <section className="grid gap-10 py-14 md:grid-cols-[1.1fr_1fr] md:items-start md:py-20">
          <div>
            <p className="text-sm text-ink-muted">Cambridge IGCSE Mathematics · prototype</p>
            <h1 className="mt-3 text-4xl leading-tight font-semibold tracking-tight sm:text-[44px]">
              A maths tutor that teaches one step at a time, and waits for you.
            </h1>
            <p className="mt-5 max-w-xl text-lg leading-relaxed text-ink-muted">
              It explains an idea, works an example on the board, then asks you to try one. If you
              get stuck it gives a hint, not the answer. Teachers see where the class is
              struggling.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Door href="/student" primary>
                Open the student workspace
              </Door>
              <Door href="/teacher">Open the teacher workspace</Door>
            </div>
            <p className="mt-4 text-sm text-ink-soft">No account needed for the prototype.</p>
          </div>

          <LessonExcerpt />
        </section>

        <section aria-labelledby="how" className="border-t border-line py-12">
          <h2 id="how" className="text-xl font-semibold">
            How a lesson runs
          </h2>
          <ol className="mt-6 grid gap-6 sm:grid-cols-3">
            {[
              ["Learn the idea", "One short explanation, written on the board as it's said."],
              ["See it worked", "A fresh example solved line by line, with the reason for each line."],
              ["Try one yourself", "Your answer is checked exactly. Wrong turns get a specific hint."],
            ].map(([title, text], i) => (
              <li key={title}>
                <p className="text-sm text-ink-soft tabular-nums">Step {i + 1}</p>
                <p className="mt-1 font-semibold">{title}</p>
                <p className="mt-1 text-[15px] leading-relaxed text-ink-muted">{text}</p>
              </li>
            ))}
          </ol>
        </section>

        <section aria-labelledby="for" className="grid gap-4 border-t border-line py-12 sm:grid-cols-2">
          <h2 id="for" className="sr-only">
            Who it&apos;s for
          </h2>
          <Panel title="For students" href="/student" cta="Start a lesson">
            <li>Type or speak your answers</li>
            <li>Ask for a hint or a different explanation any time</li>
            <li>Exam-style practice, checked line by line</li>
            <li>Picks up where you left off</li>
          </Panel>
          <Panel title="For teachers" href="/teacher" cta="Open the dashboard">
            <li>Upload a lesson recording for a transcript and summary</li>
            <li>Ask the teaching assistant about what was taught</li>
            <li>See which mistakes the class keeps making</li>
            <li>Set targeted revision for the students who need it</li>
          </Panel>
        </section>
      </main>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-5xl flex-wrap justify-between gap-2 px-5 py-6 text-sm text-ink-soft">
          <span>AI Education Ecosystem — final-year project prototype.</span>
          <span>Aiman · Khizer · Kabeer</span>
        </div>
      </footer>
    </div>
  );
}

function Door({ href, primary = false, children }: { href: string; primary?: boolean; children: ReactNode }) {
  return (
    <Link
      href={href}
      className={`inline-flex items-center gap-2 rounded-lg px-5 py-3 text-[15px] font-semibold ${focus} ${
        primary ? "bg-accent text-white hover:bg-brand-700" : "border border-line bg-white text-ink hover:border-brand-300"
      }`}
    >
      {children} <span aria-hidden>→</span>
    </Link>
  );
}

function Panel({ title, href, cta, children }: { title: string; href: string; cta: string; children: ReactNode }) {
  return (
    <div className="rounded-xl border border-line bg-white p-6">
      <h3 className="text-lg font-semibold">{title}</h3>
      <ul className="mt-3 list-disc space-y-1.5 pl-5 text-[15px] text-ink-muted marker:text-ink-soft">{children}</ul>
      <Link href={href} className={`mt-5 inline-block text-[15px] font-semibold text-accent hover:underline ${focus}`}>
        {cta} →
      </Link>
    </div>
  );
}

/** A static excerpt of a real lesson turn (illustrative, aria-hidden). */
function LessonExcerpt() {
  return (
    <figure aria-hidden className="rounded-xl border border-line bg-white text-[15px]">
      <figcaption className="flex items-center justify-between border-b border-line px-4 py-2.5 text-sm text-ink-muted">
        <span>Part 2 of 6 · Eliminate by adding</span>
        <span>Your turn</span>
      </figcaption>
      <div className="space-y-3 px-4 py-4">
        <div className="border-l-2 border-line pl-3 leading-relaxed">
          <p className="text-sm font-semibold text-danger">✗ Not quite · Sign error with a negative term</p>
          <p className="mt-1">
            The <i>y</i>-terms are +<i>y</i> and −<i>y</i>, so adding them gives 0, not 2<i>y</i>. Try
            adding the two equations again.
          </p>
        </div>
        <div className="space-y-1 rounded-lg bg-[var(--background)] px-4 py-3 font-mono text-[14px]">
          <p>
            <span className="mr-3 text-ink-soft">1</span>x + y = 10
          </p>
          <p>
            <span className="mr-3 text-ink-soft">2</span>x − y = 4
          </p>
          <p className="border-l-[3px] border-sun-400 bg-sun-100/70 pl-2">
            <span className="mr-3 text-ink-soft">3</span>2x = ?
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5 text-[13px]">
          {["Give me a hint", "Explain it differently", "I don't know"].map((s) => (
            <span key={s} className="rounded-md border border-line px-2.5 py-1 text-ink-muted">
              {s}
            </span>
          ))}
        </div>
      </div>
    </figure>
  );
}
