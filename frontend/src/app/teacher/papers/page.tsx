import type { Metadata } from "next";

import { PaperAssignmentsView } from "@/features/teacher/paper-assignments/paper-assignments-view";

export const metadata: Metadata = { title: "Past-paper assignments" };

export default function PaperAssignmentsPage() {
  return <PaperAssignmentsView />;
}
