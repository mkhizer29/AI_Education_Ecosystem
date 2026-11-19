import type { Metadata } from "next";
import { Suspense } from "react";

import { AssignmentsView } from "@/features/teacher/assignments/assignments-view";
import { SkeletonRows } from "@/features/teacher/components/skeleton";

export const metadata: Metadata = { title: "Revision assignments" };

// The assignment form reads ?students=&misconception= prefill with useSearchParams.
export default function RevisionAssignmentsPage() {
  return (
    <Suspense fallback={<SkeletonRows rows={4} label="Loading revision assignments" />}>
      <AssignmentsView />
    </Suspense>
  );
}
