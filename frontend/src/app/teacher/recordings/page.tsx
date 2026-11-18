import type { Metadata } from "next";
import { Suspense } from "react";

import { SkeletonRows } from "@/features/teacher/components/skeleton";
import { RecordingsView } from "@/features/teacher/recordings/recordings-view";

export const metadata: Metadata = { title: "My recordings" };

// RecordingsView reads ?recording= with useSearchParams, so it needs a Suspense boundary.
export default function TeacherRecordingsPage() {
  return (
    <Suspense fallback={<SkeletonRows rows={4} label="Loading recordings" />}>
      <RecordingsView />
    </Suspense>
  );
}
