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
        description="Add a recording of your teaching. It will be transcribed and summarised so you can review it and ask questions about it."
      />
      <UploadForm />
    </div>
  );
}
