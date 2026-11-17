import type { Metadata } from "next";

import { RecordingsView } from "@/features/teacher/recordings/recordings-view";

export const metadata: Metadata = { title: "My recordings" };

export default function TeacherRecordingsPage() {
  return <RecordingsView />;
}
