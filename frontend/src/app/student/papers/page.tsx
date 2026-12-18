import type { Metadata } from "next";

import { PaperLibrary } from "@/features/student/papers/paper-library";

export const metadata: Metadata = { title: "Past papers · AI Education Ecosystem" };

export default function PapersPage() {
  return <PaperLibrary />;
}
