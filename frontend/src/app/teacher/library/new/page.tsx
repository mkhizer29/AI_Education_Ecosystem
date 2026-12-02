import type { Metadata } from "next";

import { PageHeader } from "@/features/teacher/components/page-header";
import { DocumentUploadForm } from "@/features/teacher/library/document-upload-form";

export const metadata: Metadata = { title: "Add document" };

export default function AddDocumentPage() {
  return (
    <div className="space-y-7">
      <PageHeader
        eyebrow="Library"
        title="Add a document"
        description="Upload teaching material. Its text is read so you can find it by page, slide or section."
      />
      <DocumentUploadForm />
    </div>
  );
}
