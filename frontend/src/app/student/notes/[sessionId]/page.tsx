import type { Metadata } from "next";

import { NotebookRoute } from "@/features/student/notebook/notebook-route";

export const metadata: Metadata = { title: "Revision notes · AI Education Ecosystem" };

export default function NotesPage() {
  return <NotebookRoute />;
}
