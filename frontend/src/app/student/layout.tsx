import { Lexend } from "next/font/google";
import { Suspense } from "react";

import { StudentNav } from "@/features/student/ui/student-nav";
import "@/features/student/student.css";

// Lexend was designed for reading fluency; it keeps the student area friendly and clear.
const lexend = Lexend({ subsets: ["latin"], display: "swap" });

export default function StudentLayout({ children }: LayoutProps<"/student">) {
  return (
    <div className={`student-theme student-bleed ${lexend.className}`}>
      {/* The nav reads the current path, so it streams in after the static shell. */}
      <Suspense fallback={<div className="mb-6 h-[42px]" aria-hidden />}>
        <StudentNav />
      </Suspense>
      {children}
    </div>
  );
}
