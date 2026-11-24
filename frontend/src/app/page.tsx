import Link from "next/link";

import { BackendStatus } from "@/components/backend-status";
import { SiteShell } from "@/components/site-shell";

const AREAS = [
  {
    href: "/student",
    title: "Student AI Instructor",
    text: "Lesson conversation, voice, whiteboard and exam-style practice with step checking and hints.",
    owner: "Aiman · P01–P05",
  },
  {
    href: "/teacher",
    title: "Teacher Virtual TA",
    text: "Recording upload, transcription, summaries, grounded Q&A, teaching feedback and class insights.",
    owner: "Khizer · P06–P10",
  },
];

export default function Home() {
  return (
    <SiteShell>
      <div className="space-y-8">
        <section className="space-y-2">
          <h1 className="text-3xl font-semibold tracking-tight">AI Education Ecosystem</h1>
          <p className="max-w-2xl text-muted">
            Prototype foundation. Both role areas below are placeholders until their Linear issues
            are implemented. Shared learning intelligence (Kabeer · P11–P15) powers both through the
            API.
          </p>
        </section>
        <ul className="grid gap-4 sm:grid-cols-2">
          {AREAS.map((a) => (
            <li key={a.href}>
              <Link
                href={a.href}
                className="block h-full rounded-lg border border-border bg-surface p-5 hover:border-accent"
              >
                <p className="font-medium">{a.title}</p>
                <p className="mt-1 text-sm text-muted">{a.text}</p>
                <p className="mt-3 font-mono text-xs text-muted">{a.owner}</p>
              </Link>
            </li>
          ))}
        </ul>
        <BackendStatus />
      </div>
    </SiteShell>
  );
}
