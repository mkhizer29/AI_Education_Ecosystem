import type { Metadata } from "next";
import { Suspense } from "react";

import { StudentHome } from "@/features/student/home/student-home";
import { LoadingBlock } from "@/features/student/ui/states";

export const metadata: Metadata = { title: "Learn · AI Education Ecosystem" };

export default function StudentPage() {
  return (
    // The home screen reads `?topic=` from the URL, so it renders inside Suspense.
    <Suspense
      fallback={
        <div className="rounded-3xl border border-border bg-surface p-8">
          <LoadingBlock label="Loading" lines={4} />
        </div>
      }
    >
      <StudentHome />
    </Suspense>
  );
}
