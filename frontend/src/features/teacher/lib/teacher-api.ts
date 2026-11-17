/**
 * Every backend call made by the teacher workspace, through the shared typed client.
 *
 * Status today (see docs/api-contracts.md):
 *   real    — health, dev identities, curriculum (catalog/topic/questions)
 *   501     — recordings + transcript/summary/feedback/questions (P07–P10),
 *             class roster/insights, student evidence/attempts, assignments (P15)
 * When those issues ship, nothing here needs to change: the contracts are already final.
 */
import { api, ApiError, unwrap } from "@/lib/api/client";
import type {
  ClassRoster,
  CreateRevisionAssignmentRequest,
  TeacherQuestionRequest,
} from "@/lib/api/types";

// ---- Platform / curriculum (implemented) ----
export const getHealth = () => unwrap(api.GET("/api/v1/health"));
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

export type UploadRecordingInput = {
  file: File;
  teacherId: string;
  classId: string;
  title: string;
  topicId: string | null;
};

export const uploadRecording = (input: UploadRecordingInput) =>
  unwrap(
    api.POST("/api/v1/teacher/recordings", {
      body: {
        // The generated schema types binary uploads as `string`; the serializer sends the File.
        file: input.file as unknown as string,
        teacher_id: input.teacherId,
        class_id: input.classId,
        title: input.title,
        topic_id: input.topicId,
      },
      bodySerializer(body) {
        const form = new FormData();
        form.append("file", input.file, input.file.name);
        form.append("teacher_id", body.teacher_id);
        form.append("class_id", body.class_id);
        form.append("title", body.title);
        if (body.topic_id) form.append("topic_id", body.topic_id);
        return form;
      },
    }),
  );

// ---- Processing, transcript, summary (P08) ----
const recordingPath = (recordingId: string) => ({ params: { path: { recording_id: recordingId } } });

export const processRecording = (recordingId: string) =>
  unwrap(api.POST("/api/v1/teacher/recordings/{recording_id}/process", recordingPath(recordingId)));
export const getTranscript = (recordingId: string) =>
  unwrap(api.GET("/api/v1/teacher/recordings/{recording_id}/transcript", recordingPath(recordingId)));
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
export const getFeedback = (recordingId: string) =>
  unwrap(api.GET("/api/v1/teacher/recordings/{recording_id}/feedback", recordingPath(recordingId)));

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
