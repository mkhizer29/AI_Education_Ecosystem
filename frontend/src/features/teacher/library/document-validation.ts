/**
 * Client-side checks for library documents (T01). The backend stays authoritative and re-checks
 * everything, including the file's content: keep this list in sync with
 * `backend/app/domains/teacher/library_service.py` (DOCUMENT_FORMATS).
 */

/** Matches the backend default MAX_DOCUMENT_MB (see .env.example). */
export const MAX_DOCUMENT_MB = 25;

const OFFICE = "application/vnd.openxmlformats-officedocument.";

/** Extension → content types the backend accepts for it. */
export const DOCUMENT_FORMATS: Record<string, readonly string[]> = {
  pdf: ["application/pdf"],
  pptx: [`${OFFICE}presentationml.presentation`],
  docx: [`${OFFICE}wordprocessingml.document`],
  txt: ["text/plain"],
  md: ["text/markdown", "text/x-markdown", "text/plain"],
};
const GENERIC_TYPES = ["", "application/octet-stream"];
const MEDIA_EXTENSIONS = ["mp3", "wav", "m4a", "mp4", "webm"];

export const DOCUMENT_LABEL = "PDF, PowerPoint, Word, text or Markdown";
export const DOCUMENT_ACCEPT = [
  ...Object.keys(DOCUMENT_FORMATS).map((ext) => `.${ext}`),
  ...new Set(Object.values(DOCUMENT_FORMATS).flat()),
].join(",");

export type DocumentErrors = Partial<Record<"file" | "title" | "classId" | "topicId" | "category", string>>;

function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

export function documentProblem(
  file: Pick<File, "name" | "type" | "size">,
  maxMb = MAX_DOCUMENT_MB,
): string | null {
  const extension = extensionOf(file.name);
  if (MEDIA_EXTENSIONS.includes(extension)) return "This is a recording. Use “Upload lesson” for audio and video.";
  if (extension === "doc" || extension === "ppt") {
    return `Save this file as .${extension}x first; older Office files can't be read.`;
  }
  const allowedTypes = DOCUMENT_FORMATS[extension];
  if (!allowedTypes) return `Choose a ${DOCUMENT_LABEL} file.`;
  const type = file.type.toLowerCase();
  if (!GENERIC_TYPES.includes(type) && !allowedTypes.includes(type)) {
    return `This file's type (${file.type}) doesn't match its .${extension} extension.`;
  }
  if (file.size === 0) return "This file is empty.";
  if (file.size > maxMb * 1024 * 1024) return `Files must be ${maxMb} MB or smaller.`;
  return null;
}

export function validateDocument(values: {
  file: Pick<File, "name" | "type" | "size"> | null;
  title: string;
}): DocumentErrors {
  const errors: DocumentErrors = {};
  if (!values.file) errors.file = "Choose a document to upload.";
  else {
    const problem = documentProblem(values.file);
    if (problem) errors.file = problem;
  }
  const title = values.title.trim();
  if (!title) errors.title = "Give the document a title.";
  else if (title.length > 300) errors.title = "Keep the title under 300 characters.";
  return errors;
}

/** Map server-side field names (from `details.errors[].loc`) onto form fields. */
export function documentField(field: string): keyof DocumentErrors | null {
  if (field.startsWith("file")) return "file";
  if (field.startsWith("title")) return "title";
  if (field.startsWith("class_id") || field.startsWith("teacher_id")) return "classId";
  if (field.startsWith("topic_id")) return "topicId";
  if (field.startsWith("category")) return "category";
  return null;
}
