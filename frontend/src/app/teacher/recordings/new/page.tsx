import type { Metadata } from "next";

import { PageHeader } from "@/features/teacher/components/page-header";
import { UploadForm } from "@/features/teacher/recordings/upload-form";

export const metadata: Metadata = { title: "Upload lesson" };

export default function UploadLessonPage() {
  return (
    <div className="space-y-7">
      <PageHeader
        eyebrow="Recordings"
        title="Upload a lesson"
        description="Add a recording of your teaching. Once it's stored, you can start processing to get a transcript and summary, then ask questions about it."
      />
      <UploadForm />
    </div>
  );
}
