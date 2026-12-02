import type { Metadata } from "next";

import { SystemView } from "@/features/teacher/settings/system-view";

export const metadata: Metadata = { title: "System health" };

export default function SystemHealthPage() {
  return <SystemView />;
}
