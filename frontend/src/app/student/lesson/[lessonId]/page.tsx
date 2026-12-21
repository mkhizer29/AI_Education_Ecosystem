import type { Metadata } from "next";
import { Suspense } from "react";

import { LessonRoute } from "@/features/student/lesson/lesson-room";
import { LoadingBlock } from "@/features/student/ui/states";

export const metadata: Metadata = { title: "Lesson · AI Education Ecosystem" };

export default function LessonPage() {
  return (
    // The lesson ID is read from the URL on the client, so the room renders inside Suspense.
    <Suspense
      fallback={
        <div className="rounded-3xl border border-border bg-surface p-8">
          <LoadingBlock label="Opening lesson" lines={5} />
        </div>
      }
    >
      <LessonRoute />
    </Suspense>
  );
}
