import type { Metadata } from "next";
import { Suspense } from "react";

import { AssistantView } from "@/features/teacher/assistant/assistant-view";
import { SkeletonRows } from "@/features/teacher/components/skeleton";

export const metadata: Metadata = { title: "Virtual TA" };

export default function VirtualTaPage() {
  return (
    <Suspense fallback={<SkeletonRows rows={4} label="Loading Virtual TA" />}>
      <AssistantView />
    </Suspense>
  );
}
