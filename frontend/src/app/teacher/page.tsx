import type { Metadata } from "next";

import { DashboardView } from "@/features/teacher/dashboard/dashboard-view";

export const metadata: Metadata = { title: "Dashboard" };

export default function TeacherDashboardPage() {
  return <DashboardView />;
}
