import type { Metadata } from "next";
import { Suspense } from "react";

import { PracticeHome } from "@/features/student/practice/practice-home";
import { LoadingBlock } from "@/features/student/ui/states";

export const metadata: Metadata = { title: "Practice · AI Education Ecosystem" };

export default function PracticePage() {
  return (
    <Suspense
      fallback={
        <div className="rounded-3xl border border-border bg-surface p-8">
          <LoadingBlock label="Loading" lines={4} />
        </div>
      }
    >
      <PracticeHome />
    </Suspense>
  );
}
