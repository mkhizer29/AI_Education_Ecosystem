/**
 * Every backend call made by the teacher workspace, through the shared typed client.
 *
 * Status today (see docs/api-contracts.md):
 *   real    — health, dev identities, curriculum (catalog/topic/questions),
 *             recordings upload/list/get (P07), process/transcript/summary/views (P08),
 *             Virtual TA questions (P09), teaching feedback read + generate (P10)
 *   501     — class roster/insights, student evidence/attempts, assignments (P15, Kabeer)
 * When P15 ships, nothing here needs to change: its contracts are already final.
 */
import { api, ApiError, unwrap } from "@/lib/api/client";
import type {
  ClassRoster,
  CreatePaperAssignmentRequest,
  CreateRevisionAssignmentRequest,
  DocumentCategory,
  LibraryCategory,
  LibraryQuestionRequest,
  LibraryStatus,
  TeacherQuestionRequest,
  TranscriptViewMode,
  UpdateDocumentRequest,
  UpdateLessonPlanRequest,
} from "@/lib/api/types";

// ---- Platform / curriculum (implemented) ----
export const getHealth = () => unwrap(api.GET("/api/v1/health"));
/** Aggregated system status (S07): no personal data. */
export const getOpsStatus = () => unwrap(api.GET("/api/v1/ops/status"));
export const getIdentities = () => unwrap(api.GET("/api/v1/dev/identities"));
export const getCatalog = () => unwrap(api.GET("/api/v1/curriculum/catalog"));
export const getTopic = (topicId: string) =>
  unwrap(api.GET("/api/v1/curriculum/topics/{topic_id}", { params: { path: { topic_id: topicId } } }));
export const getTopicQuestions = (topicId: string) =>
  unwrap(
    api.GET("/api/v1/curriculum/topics/{topic_id}/questions", {
      params: { path: { topic_id: topicId } },
    }),
  );

// ---- Recordings (P07) ----
export const listRecordings = (teacherId: string, classId?: string) =>
  unwrap(
    api.GET("/api/v1/teacher/recordings", {
      params: { query: { teacher_id: teacherId, class_id: classId } },
    }),
  );

export const getRecording = (recordingId: string) =>
  unwrap(
    api.GET("/api/v1/teacher/recordings/{recording_id}", {
      params: { path: { recording_id: recordingId } },
    }),
  );

export type UploadProgress = { loaded: number; total: number };

export type UploadRecordingInput = {
  file: File;
  teacherId: string;
  classId: string;
  title: string;
  topicId: string | null;
  /** Called as bytes are sent (real browser upload progress). */
  onProgress?: (progress: UploadProgress) => void;
  /** Abort the upload. `unwrap` then rejects; callers check `signal.aborted` to tell it apart. */
  signal?: AbortSignal;
};

/**
 * A `fetch` replacement for one request that sends `body` with XMLHttpRequest, because `fetch`
 * cannot report upload progress. Errors still flow through `unwrap` like any other call.
 */
function progressFetch(
  body: FormData,
  onProgress: UploadRecordingInput["onProgress"],
  signal: AbortSignal | undefined,
) {
  return (request: Request) =>
    new Promise<Response>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open(request.method, request.url);
      request.headers.forEach((value, key) => {
        // The browser writes the multipart Content-Type (with boundary) for FormData bodies.
        if (key.toLowerCase() !== "content-type") xhr.setRequestHeader(key, value);
      });
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable) onProgress?.({ loaded: event.loaded, total: event.total });
      };
      xhr.onload = () => {
        const headers = new Headers();
        for (const line of xhr.getAllResponseHeaders().trim().split(/\r?\n/)) {
          const i = line.indexOf(":");
          if (i > 0) headers.append(line.slice(0, i).trim(), line.slice(i + 1).trim());
        }
        resolve(new Response(xhr.responseText, { status: xhr.status, statusText: xhr.statusText, headers }));
      };
      // Status 0: connection refused/reset or CORS failure. `unwrap` reports it as a network error.
      xhr.onerror = () => reject(new TypeError("Network request failed"));
      xhr.ontimeout = () => reject(new TypeError("Network request timed out"));
      const abort = () => xhr.abort();
      xhr.onabort = () => reject(new DOMException("Upload cancelled", "AbortError"));
      if (signal?.aborted) return reject(new DOMException("Upload cancelled", "AbortError"));
      signal?.addEventListener("abort", abort, { once: true });
      xhr.onloadend = () => signal?.removeEventListener("abort", abort);
      xhr.send(body);
    });
}

export const uploadRecording = (input: UploadRecordingInput) => {
  const form = new FormData();
  form.append("file", input.file, input.file.name);
  form.append("teacher_id", input.teacherId);
  form.append("class_id", input.classId);
  form.append("title", input.title);
  if (input.topicId) form.append("topic_id", input.topicId);

  return unwrap(
    api.POST("/api/v1/teacher/recordings", {
      // Typed against the contract; the generated schema types binary uploads as `string`.
      body: {
        file: input.file as unknown as string,
        teacher_id: input.teacherId,
        class_id: input.classId,
        title: input.title,
        topic_id: input.topicId,
      },
      bodySerializer: () => form,
      fetch: progressFetch(form, input.onProgress, input.signal),
    }),
  );
};

// ---- Content library (T01) ----
export const listLibrary = (
  teacherId: string,
  f: {
    q: string;
    category: LibraryCategory | "";
    topicId: string;
    classId: string;
    status: LibraryStatus | "";
    limit: number;
    offset: number;
  },
) =>
  unwrap(
    api.GET("/api/v1/teacher/library/items", {
      params: {
        query: {
          teacher_id: teacherId,
          q: f.q || undefined,
          category: f.category || undefined,
          topic_id: f.topicId || undefined,
          class_id: f.classId || undefined,
          status: f.status || undefined,
          limit: f.limit,
          offset: f.offset,
        },
      },
    }),
  );

const documentParams = (documentId: string, teacherId: string) => ({
  params: { path: { document_id: documentId }, query: { teacher_id: teacherId } },
});

export const getDocument = (documentId: string, teacherId: string) =>
  unwrap(api.GET("/api/v1/teacher/library/documents/{document_id}", documentParams(documentId, teacherId)));
export const getPassages = (documentId: string, teacherId: string) =>
  unwrap(api.GET("/api/v1/teacher/library/documents/{document_id}/passages", documentParams(documentId, teacherId)));
export const retryDocument = (documentId: string, teacherId: string) =>
  unwrap(api.POST("/api/v1/teacher/library/documents/{document_id}/process", documentParams(documentId, teacherId)));
export const updateDocument = (documentId: string, body: UpdateDocumentRequest) =>
  unwrap(
    api.PATCH("/api/v1/teacher/library/documents/{document_id}", {
      params: { path: { document_id: documentId } },
      body,
    }),
  );

/** Ask across recordings and documents (T02). */
export const askLibrary = (body: LibraryQuestionRequest) =>
  unwrap(api.POST("/api/v1/teacher/library/questions", { body }));

export type UploadDocumentInput = {
  file: File;
  teacherId: string;
  title: string;
  classId: string | null;
  /** Null: detected from the content. */
  topicId: string | null;
  category: DocumentCategory | null;
  onProgress?: (progress: UploadProgress) => void;
  signal?: AbortSignal;
};

export const uploadDocument = (input: UploadDocumentInput) => {
  const form = new FormData();
  form.append("file", input.file, input.file.name);
  form.append("teacher_id", input.teacherId);
  form.append("title", input.title);
  if (input.classId) form.append("class_id", input.classId);
  if (input.topicId) form.append("topic_id", input.topicId);
  if (input.category) form.append("category", input.category);
  return unwrap(
    api.POST("/api/v1/teacher/library/documents", {
      // Typed against the contract; the generated schema types binary uploads as `string`.
      body: { file: input.file as unknown as string, teacher_id: input.teacherId, title: input.title },
      bodySerializer: () => form,
      fetch: progressFetch(form, input.onProgress, input.signal),
    }),
  );
};

// ---- Processing, transcript, summary (P08) ----
const recordingPath = (recordingId: string) => ({ params: { path: { recording_id: recordingId } } });

export const processRecording = (recordingId: string) =>
  unwrap(api.POST("/api/v1/teacher/recordings/{recording_id}/process", recordingPath(recordingId)));
export const getTranscript = (recordingId: string) =>
  unwrap(api.GET("/api/v1/teacher/recordings/{recording_id}/transcript", recordingPath(recordingId)));
/** A transcript display mode. Reads stored data only (never triggers an AI call). */
export const getTranscriptView = (recordingId: string, mode: TranscriptViewMode) =>
  unwrap(
    api.GET("/api/v1/teacher/recordings/{recording_id}/transcript/views/{mode}", {
      params: { path: { recording_id: recordingId, mode } },
    }),
  );
/** Generate a mixed/english view once (202), or get the cached one (200). */
export const generateTranscriptView = (recordingId: string, mode: Exclude<TranscriptViewMode, "original">) =>
  unwrap(
    api.POST("/api/v1/teacher/recordings/{recording_id}/transcript/views/{mode}", {
      params: { path: { recording_id: recordingId, mode } },
    }),
  );
export const getSummary = (recordingId: string) =>
  unwrap(api.GET("/api/v1/teacher/recordings/{recording_id}/summary", recordingPath(recordingId)));

// ---- Virtual TA (P09) and feedback (P10) ----
export const askRecordingQuestion = (recordingId: string, body: TeacherQuestionRequest) =>
  unwrap(
    api.POST("/api/v1/teacher/recordings/{recording_id}/questions", {
      ...recordingPath(recordingId),
      body,
    }),
  );
/** Stored teaching feedback only (never triggers an AI call). 409 reason tells why it's missing. */
export const getFeedback = (recordingId: string) =>
  unwrap(api.GET("/api/v1/teacher/recordings/{recording_id}/feedback", recordingPath(recordingId)));
/** Explicit teacher action: generate feedback once (returns the stored feedback if it exists). */
export const generateFeedback = (recordingId: string) =>
  unwrap(
    api.POST("/api/v1/teacher/recordings/{recording_id}/feedback/generate", recordingPath(recordingId)),
  );

// ---- Lesson plan and coverage (T03) ----
const ownedRecording = (recordingId: string, teacherId: string) => ({
  params: { path: { recording_id: recordingId }, query: { teacher_id: teacherId } },
});
/** Stored comparison only (never triggers an AI call). Includes the current plan. */
export const getCoverage = (recordingId: string, teacherId: string) =>
  unwrap(api.GET("/api/v1/teacher/recordings/{recording_id}/coverage", ownedRecording(recordingId, teacherId)));
/** Explicit teacher action: starts a background comparison (202), or returns the current one (200). */
export const generateCoverage = (recordingId: string, teacherId: string) =>
  unwrap(api.POST("/api/v1/teacher/recordings/{recording_id}/coverage/generate", ownedRecording(recordingId, teacherId)));
export const updateLessonPlan = (recordingId: string, body: UpdateLessonPlanRequest) =>
  unwrap(api.PUT("/api/v1/teacher/recordings/{recording_id}/plan", { ...recordingPath(recordingId), body }));

// ---- Learning intelligence (P15) ----
export type RosterResult = { roster: ClassRoster; source: "api" | "dev" };

/**
 * Class roster from P15. Until it ships (501), falls back to the seeded development identities —
 * still real backend data, labelled with `source: "dev"`.
 */
export async function getClassRoster(classId: string): Promise<RosterResult> {
  try {
    const roster = await unwrap(
      api.GET("/api/v1/classes/{class_id}", { params: { path: { class_id: classId } } }),
    );
    return { roster, source: "api" };
  } catch (error) {
    if (!(error instanceof ApiError && error.isNotImplemented)) throw error;
    const identities = await getIdentities();
    const roster = identities.classes.find((c) => c.class_id === classId);
    if (!roster) throw error;
    return { roster, source: "dev" };
  }
}

export const getClassInsights = (classId: string, topicId: string) =>
  unwrap(
    api.GET("/api/v1/classes/{class_id}/topics/{topic_id}/insights", {
      params: { path: { class_id: classId, topic_id: topicId } },
    }),
  );

export const getStudentEvidence = (studentId: string, topicId: string) =>
  unwrap(
    api.GET("/api/v1/students/{student_id}/topics/{topic_id}/evidence", {
      params: { path: { student_id: studentId, topic_id: topicId } },
    }),
  );

export const getStudentAttempts = (studentId: string, topicId: string) =>
  unwrap(
    api.GET("/api/v1/students/{student_id}/attempts", {
      params: { path: { student_id: studentId }, query: { topic_id: topicId } },
    }),
  );

export const listTeacherAssignments = (teacherId: string) =>
  unwrap(api.GET("/api/v1/assignments", { params: { query: { teacher_id: teacherId } } }));

export const createAssignments = (body: CreateRevisionAssignmentRequest) =>
  unwrap(api.POST("/api/v1/assignments", { body }));

// ---- Past-paper assignments and remediation (E07) ----
export const listPublishedPapers = () => unwrap(api.GET("/api/v1/papers"));

export const getPaper = (paperId: string) =>
  unwrap(api.GET("/api/v1/papers/{paper_id}", { params: { path: { paper_id: paperId } } }));

export const listPaperAssignments = (teacherId: string) =>
  unwrap(api.GET("/api/v1/paper-assignments", { params: { query: { teacher_id: teacherId } } }));

export const createPaperAssignments = (body: CreatePaperAssignmentRequest) =>
  unwrap(api.POST("/api/v1/paper-assignments", { body }));

export const getPaperAssignmentReview = (assignmentId: string, teacherId: string) =>
  unwrap(
    api.GET("/api/v1/paper-assignments/{assignment_id}/review", {
      params: { path: { assignment_id: assignmentId }, query: { teacher_id: teacherId } },
    }),
  );

export const createPaperRemediation = (assignmentId: string, teacherId: string, note?: string) =>
  unwrap(
    api.POST("/api/v1/paper-assignments/{assignment_id}/remediation", {
      params: { path: { assignment_id: assignmentId } },
      body: { teacher_id: teacherId, question_ids: [], ...(note ? { note } : {}) },
    }),
  );
