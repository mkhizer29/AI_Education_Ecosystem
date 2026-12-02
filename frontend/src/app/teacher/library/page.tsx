import type { Metadata } from "next";
import { Suspense } from "react";

import { SkeletonRows } from "@/features/teacher/components/skeleton";
import { LibraryView } from "@/features/teacher/library/library-view";

export const metadata: Metadata = { title: "Content library" };

// LibraryView reads its filters with useSearchParams, so it needs a Suspense boundary.
export default function TeacherLibraryPage() {
  return (
    <Suspense fallback={<SkeletonRows rows={4} label="Loading library" />}>
      <LibraryView />
    </Suspense>
  );
}
