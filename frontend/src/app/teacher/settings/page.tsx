import type { Metadata } from "next";

import { SettingsView } from "@/features/teacher/settings/settings-view";

export const metadata: Metadata = { title: "Settings" };

export default function TeacherSettingsPage() {
  return <SettingsView />;
}
