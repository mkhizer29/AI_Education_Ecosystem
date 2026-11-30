import type { Metadata } from "next";
import { Suspense } from "react";

import { StudentHome } from "@/features/student/home/student-home";
import { LoadingBlock } from "@/features/student/ui/states";

export const metadata: Metadata = { title: "Learn · AI Education Ecosystem" };

export default function StudentPage() {
  return (
    // The home screen reads `?topic=` from the URL, so it renders inside Suspense.
    <div className="space-y-4">
      <a href="/tutor-studio/index.html" className="block rounded-2xl border border-sky-200 bg-sky-50 px-5 py-3 text-sky-950 hover:bg-sky-100">
        <strong>Classroom studio</strong>
        <span className="ml-2 text-sm">Choose a 3D tutor and work through simultaneous equations.</span>
      </a>
    <Suspense
      fallback={
        <div className="rounded-3xl border border-border bg-surface p-8">
          <LoadingBlock label="Loading" lines={4} />
        </div>
      }
    >
      <StudentHome />
    </Suspense>
    </div>
  );
}
