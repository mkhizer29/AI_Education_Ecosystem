import type { Metadata } from "next";

import { BackendStatus } from "@/components/backend-status";
import { ModulePlaceholder } from "@/components/module-placeholder";

export const metadata: Metadata = { title: "Teacher workspace · AI Education Ecosystem" };

const MODULES = [
  {
    issue: "P06",
    title: "Teacher dashboard",
    description: "Recordings, analysis, Q&A panel, linked student results and assign-revision control.",
  },
  {
    issue: "P07",
    title: "Lesson recording upload",
    description: "Upload with processing status via POST /api/v1/teacher/recordings.",
  },
  {
    issue: "P08",
    title: "Transcription and summaries",
    description: "Timestamped transcript, lesson summary and topics covered.",
  },
  {
    issue: "P09",
    title: "Virtual TA Q&A",
    description: "Answers grounded in the transcript, with timestamps; admits when it doesn't know.",
  },
  {
    issue: "P10",
    title: "Teaching feedback and class insights",
    description: "Evidence-linked observations, student mistakes by concept, revision assignments.",
  },
];

export default function TeacherPage() {
  return (
    <ModulePlaceholder
      role="Teacher Virtual TA"
      owner="Khizer (P06–P10)"
      summary="This route will host the teacher workspace: lesson recordings and their analysis, a grounded virtual TA, and insights into linked students' practice."
      modules={MODULES}
    >
      <BackendStatus />
    </ModulePlaceholder>
  );
}
