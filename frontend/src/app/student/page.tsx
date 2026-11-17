import type { Metadata } from "next";
import { Suspense } from "react";

import { Classroom } from "@/features/student/classroom/classroom";
import { LoadingBlock } from "@/features/student/ui/states";
import "@/features/student/student.css";

export const metadata: Metadata = { title: "Student classroom · AI Education Ecosystem" };

export default function StudentPage() {
  return (
    // The classroom reads `?topic=&lesson=` from the URL, so it renders inside Suspense.
    <Suspense
      fallback={
        <div className="rounded-3xl border border-border bg-surface p-8">
          <LoadingBlock label="Loading classroom" lines={4} />
        </div>
      }
    >
      <Classroom />
    </Suspense>
  );
}
