import type { Metadata } from "next";
import { Suspense } from "react";

import { PracticeEntryRoute } from "@/features/student/practice/practice-entry";
import { LoadingBlock } from "@/features/student/ui/states";

export const metadata: Metadata = { title: "Practice · AI Education Ecosystem" };

export default function PracticeQuestionPage() {
  return (
    // The question ID is read from the URL on the client, so the page renders inside Suspense.
    <Suspense
      fallback={
        <div className="mx-auto max-w-3xl rounded-3xl border border-border bg-surface p-6">
          <LoadingBlock label="Loading question" lines={4} />
        </div>
      }
    >
      <PracticeEntryRoute />
    </Suspense>
  );
}
