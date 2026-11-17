import type { Metadata } from "next";

import { InsightsView } from "@/features/teacher/insights/insights-view";

export const metadata: Metadata = { title: "Student insights" };

export default function StudentInsightsPage() {
  return <InsightsView />;
}
