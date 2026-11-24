import { Lexend } from "next/font/google";
import { Suspense } from "react";

import { StudentShell } from "@/features/student/ui/student-shell";
import "@/features/student/student.css";

// Lexend was designed for reading fluency; it keeps the student area friendly and clear.
const lexend = Lexend({ subsets: ["latin"], display: "swap" });

// The student window fills the screen on the warm canvas, like the teacher workspace. The logo in
// its sidebar links back to the home page, so no extra site header is needed.
export default function StudentLayout({ children }: LayoutProps<"/student">) {
  return (
    <div className={`student-theme min-h-dvh p-2 sm:p-3 md:p-4 ${lexend.className}`}>
      {/* The shell reads the current path, so it streams in after the static shell. */}
      <Suspense fallback={<div className="min-h-[calc(100dvh-2rem)] rounded-[28px] border border-border" aria-hidden />}>
        <StudentShell>{children}</StudentShell>
      </Suspense>
    </div>
  );
}
