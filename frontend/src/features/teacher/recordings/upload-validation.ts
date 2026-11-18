/**
 * Client-side checks mirroring the P07 upload rules (title 1–300 chars, required class, supported
 * media file within the size limit). The backend stays authoritative and re-checks everything,
 * including the file signature: keep this list in sync with
 * `backend/app/domains/teacher/recording_service.py` (SUPPORTED_FORMATS).
 */

/** Matches the backend default MAX_UPLOAD_MB (see .env.example). */
export const MAX_UPLOAD_MB = 200;

/** Extension → content types the backend accepts for it. */
export const SUPPORTED_FORMATS: Record<string, readonly string[]> = {
  mp3: ["audio/mpeg", "audio/mp3", "audio/mpeg3", "audio/x-mpeg-3"],
  wav: ["audio/wav", "audio/x-wav", "audio/wave", "audio/vnd.wave"],
  m4a: ["audio/mp4", "audio/x-m4a", "audio/m4a", "audio/aac"],
  mp4: ["video/mp4", "audio/mp4"],
  webm: ["video/webm", "audio/webm"],
};
/** Browsers sometimes send these for valid media; the extension (and server signature check) decide. */
const GENERIC_TYPES = ["", "application/octet-stream"];

export const ACCEPTED_EXTENSIONS = Object.keys(SUPPORTED_FORMATS);
export const SUPPORTED_LABEL = "MP3, WAV, M4A, MP4 or WebM";
export const ACCEPT_ATTRIBUTE = [
  ...ACCEPTED_EXTENSIONS.map((ext) => `.${ext}`),
  ...new Set(Object.values(SUPPORTED_FORMATS).flat()),
].join(",");

export type UploadValues = { file: File | null; title: string; classId: string; topicId: string };
export type UploadErrors = Partial<Record<"file" | "title" | "classId" | "topicId", string>>;

export function fileExtension(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
}

export function fileProblem(file: Pick<File, "name" | "type" | "size">, maxMb = MAX_UPLOAD_MB): string | null {
  const allowedTypes = SUPPORTED_FORMATS[fileExtension(file.name)];
  if (!allowedTypes) return `Choose an ${SUPPORTED_LABEL} file.`;
  const type = file.type.toLowerCase();
  if (!GENERIC_TYPES.includes(type) && !allowedTypes.includes(type)) {
    return `This file's type (${file.type}) doesn't match its .${fileExtension(file.name)} extension.`;
  }
  if (file.size === 0) return "This file is empty.";
  if (file.size > maxMb * 1024 * 1024) return `Files must be ${maxMb} MB or smaller.`;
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

/** Map server-side field names (from `details.errors[].loc`) onto form fields. */
export function serverFieldToFormField(field: string): keyof UploadErrors | null {
  if (field.startsWith("file")) return "file";
  if (field.startsWith("title")) return "title";
  if (field.startsWith("class_id") || field.startsWith("teacher_id")) return "classId";
  if (field.startsWith("topic_id")) return "topicId";
  return null;
}

/** Default title from a filename: "week-6_elimination.mp3" → "week 6 elimination". */
export function titleFromFilename(name: string): string {
  return name.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " ").trim();
}
