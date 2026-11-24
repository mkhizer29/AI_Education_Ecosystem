import type { Metadata } from "next";
import { Suspense } from "react";

import { AnalysisView } from "@/features/teacher/analysis/analysis-view";
import { SkeletonRows } from "@/features/teacher/components/skeleton";

export const metadata: Metadata = { title: "Lesson analysis" };

// AnalysisView reads ?recording=&tab= with useSearchParams, so it needs a Suspense boundary.
export default function LessonAnalysisPage() {
  return (
    <Suspense fallback={<SkeletonRows rows={4} label="Loading lesson analysis" />}>
      <AnalysisView />
    </Suspense>
  );
}
