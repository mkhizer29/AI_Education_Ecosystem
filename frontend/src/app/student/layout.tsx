import { Lexend } from "next/font/google";
import { Suspense } from "react";

import { StudentShell } from "@/features/student/ui/student-shell";
import "@/features/student/student.css";

// Lexend was designed for reading fluency; it keeps the student area friendly and clear.
const lexend = Lexend({ subsets: ["latin"], display: "swap" });

export default function StudentLayout({ children }: LayoutProps<"/student">) {
  return (
    <div className={`student-theme student-bleed ${lexend.className}`}>
      {/* The shell reads the current path, so it streams in after the static shell. */}
      <Suspense fallback={<div className="min-h-[calc(100dvh-9rem)] rounded-[28px] border border-border" aria-hidden />}>
        <StudentShell>{children}</StudentShell>
      </Suspense>
    </div>
  );
}
