import { Suspense } from "react";

import { StudentShell } from "@/features/student/ui/student-shell";
import "@/features/student/student.css";

// The student workspace fills the screen on the airy canvas, like the teacher workspace. The logo in
// its sidebar links back to the home page, so no extra site header is needed.
export default function StudentLayout({ children }: LayoutProps<"/student">) {
  return (
    <div className="student-theme font-brand min-h-dvh">
      {/* The shell reads the current path, so it streams in after the static shell. */}
      <Suspense fallback={<div className="min-h-dvh" aria-hidden />}>
        <StudentShell>{children}</StudentShell>
      </Suspense>
    </div>
  );
}
