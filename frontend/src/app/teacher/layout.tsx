import type { Metadata } from "next";

import { TeacherShell } from "@/features/teacher/components/teacher-shell";
import { TeacherWorkspaceProvider } from "@/features/teacher/lib/teacher-context";

export const metadata: Metadata = {
  title: { default: "Teacher workspace · AI Learn", template: "%s · AI Learn" },
  description: "Lesson recordings, analysis, a grounded virtual TA and student insights.",
};

export default function TeacherLayout({ children }: LayoutProps<"/teacher">) {
  return (
    <TeacherWorkspaceProvider>
      <TeacherShell>{children}</TeacherShell>
    </TeacherWorkspaceProvider>
  );
}
