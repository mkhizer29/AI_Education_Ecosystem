import type { Metadata } from "next";

import { BackendStatus } from "@/components/backend-status";
import { ModulePlaceholder } from "@/components/module-placeholder";

export const metadata: Metadata = { title: "Student classroom · AI Education Ecosystem" };

const MODULES = [
  {
    issue: "P01",
    title: "Student classroom UI",
    description: "Board/topic selection, lesson chat panel, speech buttons and entry to practice.",
  },
  {
    issue: "P02",
    title: "AI teaching conversation",
    description: "Topic-aware explanations and follow-ups via /api/v1/instructor/*.",
  },
  {
    issue: "P03",
    title: "Voice input and spoken replies",
    description: "Push-to-talk speech-to-text and read-aloud responses with visible fallbacks.",
  },
  {
    issue: "P04",
    title: "Teaching whiteboard",
    description: "Renders whiteboard actions (equations, highlights) and student markups.",
  },
  {
    issue: "P05",
    title: "Exam-style practice workspace",
    description: "Typed steps, annotations, step checks and progressive hints via /api/v1/practice/*.",
  },
];

export default function StudentPage() {
  return (
    <ModulePlaceholder
      role="Student AI Instructor"
      owner="Kabeer (P01–P05)"
      summary="This route will host the student classroom: a live AI lesson on the selected Mathematics topic, voice interaction, a math whiteboard and the practice workspace."
      modules={MODULES}
    >
      <BackendStatus />
    </ModulePlaceholder>
  );
}
