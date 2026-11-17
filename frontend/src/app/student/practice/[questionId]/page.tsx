import type { Metadata } from "next";
import { Suspense } from "react";

import { PracticeEntry } from "@/features/student/practice/practice-entry";
import { LoadingBlock } from "@/features/student/ui/states";
import "@/features/student/student.css";

export const metadata: Metadata = { title: "Practice · AI Education Ecosystem" };

export default function PracticePage({ params }: PageProps<"/student/practice/[questionId]">) {
  return (
    <Suspense
      fallback={
        <div className="mx-auto max-w-3xl rounded-2xl border border-border bg-surface p-6">
          <LoadingBlock label="Loading question" lines={4} />
        </div>
      }
    >
      <PracticeQuestion params={params} />
    </Suspense>
  );
}

async function PracticeQuestion({ params }: Pick<PageProps<"/student/practice/[questionId]">, "params">) {
  const { questionId } = await params;
  return <PracticeEntry questionId={questionId} />;
}
