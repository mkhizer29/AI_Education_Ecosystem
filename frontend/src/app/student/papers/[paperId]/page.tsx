import type { Metadata } from "next";
import { Suspense } from "react";

import { PaperWorkspaceRoute } from "@/features/student/papers/paper-workspace";
import { LoadingBlock } from "@/features/student/ui/states";

export const metadata: Metadata = { title: "Paper · AI Education Ecosystem" };

export default function PaperPage() {
  return (
    // The paper ID is read from the URL on the client, so the page renders inside Suspense.
    <Suspense
      fallback={
        <div className="rounded-3xl border border-border bg-surface p-6">
          <LoadingBlock label="Opening paper" lines={6} />
        </div>
      }
    >
      <PaperWorkspaceRoute />
    </Suspense>
  );
}
