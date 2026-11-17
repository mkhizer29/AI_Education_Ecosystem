/** Client-side checks mirroring the upload contract (title 1–300 chars, required class, audio/video). */

/** Matches the backend default MAX_UPLOAD_MB (see .env.example); the server stays authoritative. */
export const MAX_UPLOAD_MB = 200;

export const ACCEPTED_EXTENSIONS = ["mp3", "wav", "m4a", "aac", "ogg", "webm", "mp4", "mov", "mkv"];
export const ACCEPT_ATTRIBUTE = "audio/*,video/*,.mp3,.wav,.m4a,.aac,.ogg,.webm,.mp4,.mov,.mkv";

export type UploadValues = { file: File | null; title: string; classId: string; topicId: string };
export type UploadErrors = Partial<Record<"file" | "title" | "classId" | "topicId", string>>;

export function fileProblem(file: File): string | null {
  const extension = file.name.split(".").pop()?.toLowerCase() ?? "";
  const isMedia = file.type.startsWith("audio/") || file.type.startsWith("video/");
  if (!isMedia && !ACCEPTED_EXTENSIONS.includes(extension)) {
    return "Choose an audio or video file (MP3, WAV, M4A, MP4, WebM or MOV).";
  }
  if (file.size === 0) return "This file is empty.";
  if (file.size > MAX_UPLOAD_MB * 1024 * 1024) return `Files must be ${MAX_UPLOAD_MB} MB or smaller.`;
  return null;
}

export function validateUpload(values: UploadValues): UploadErrors {
  const errors: UploadErrors = {};
  if (!values.file) errors.file = "Choose a lesson recording to upload.";
  else {
    const problem = fileProblem(values.file);
    if (problem) errors.file = problem;
  }
  const title = values.title.trim();
  if (!title) errors.title = "Give the lesson a title.";
  else if (title.length > 300) errors.title = "Keep the title under 300 characters.";
  if (!values.classId) errors.classId = "Choose the class this lesson was taught to.";
  return errors;
}

/** Map server-side 422 field names onto form fields. */
export function serverFieldToFormField(field: string): keyof UploadErrors | null {
  if (field.startsWith("file")) return "file";
  if (field.startsWith("title")) return "title";
  if (field.startsWith("class_id")) return "classId";
  if (field.startsWith("topic_id")) return "topicId";
  return null;
}
