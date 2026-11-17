import type { Metadata } from "next";
import { Fraunces, Manrope } from "next/font/google";

import { TeacherShell } from "@/features/teacher/components/teacher-shell";
import { TeacherWorkspaceProvider } from "@/features/teacher/lib/teacher-context";

// Teacher-area typography: a refined soft serif for headings, a clean geometric sans for UI text.
const display = Fraunces({
  subsets: ["latin"],
  variable: "--font-teacher-display",
  axes: ["opsz", "SOFT"],
  display: "swap",
});
const sans = Manrope({ subsets: ["latin"], variable: "--font-teacher-sans", display: "swap" });

export const metadata: Metadata = {
  title: { default: "Teacher workspace · AI Education", template: "%s · AI Education" },
  description: "Lesson recordings, analysis, a grounded virtual TA and student insights.",
};

export default function TeacherLayout({ children }: LayoutProps<"/teacher">) {
  return (
    <div className={`${display.variable} ${sans.variable} contents`}>
      <TeacherWorkspaceProvider>
        <TeacherShell>{children}</TeacherShell>
      </TeacherWorkspaceProvider>
    </div>
  );
}
