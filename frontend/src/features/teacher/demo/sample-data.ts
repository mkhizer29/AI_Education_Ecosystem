/**
 * SAMPLE DATA — for UI preview only.
 *
 * Used exclusively when (a) the endpoint answers 501 because its Linear issue is not built yet AND
 * (b) the teacher has switched on "Preview with sample data". Every screen that renders these
 * values shows a "Sample data" label. Typed against the generated contracts, so the shapes are
 * exactly what P07–P10 / P15 will return; IDs reuse the seeded teacher/class/students/topic.
 * Delete an entry once its endpoint is implemented.
 */
import type {
  ClassTopicInsights,
  LessonSummary,
  Recording,
  RecordingList,
  RevisionAssignmentList,
  StudentAttemptHistory,
  StudentTopicEvidence,
  TeachingFeedback,
  Transcript,
  TranscriptSegment,
} from "@/lib/api/types";

const TEACHER = "tch_demo_khan";
const CLASS = "cls_demo_grade10";
const TOPIC = "topic_simultaneous_linear_equations";

const recording = (r: Partial<Recording> & Pick<Recording, "recording_id" | "title" | "status">) =>
  ({
    teacher_id: TEACHER,
    class_id: CLASS,
    topic_id: TOPIC,
    original_filename: `${r.recording_id.replace("rec_sample_", "")}.mp3`,
    content_type: "audio/mpeg",
    size_bytes: 18_400_000,
    duration_ms: 1_512_000,
    error: null,
    created_at: "2026-11-14T09:10:00Z",
    updated_at: "2026-11-14T09:40:00Z",
    ...r,
  }) satisfies Recording;

export const SAMPLE_RECORDINGS: RecordingList = {
  recordings: [
    recording({
      recording_id: "rec_sample_week7",
      title: "Week 7 · Scaling equations before eliminating",
      status: "summarizing",
      original_filename: "week7-scaling.mp4",
      content_type: "video/mp4",
      size_bytes: 96_200_000,
      duration_ms: 1_745_000,
      created_at: "2026-11-16T10:05:00Z",
      updated_at: "2026-11-16T10:21:00Z",
    }),
    recording({
      recording_id: "rec_sample_week6",
      title: "Week 6 · Solving simultaneous equations by elimination",
      status: "ready",
      created_at: "2026-11-14T09:10:00Z",
    }),
    recording({
      recording_id: "rec_sample_week5",
      title: "Week 5 · Forming equations from word problems",
      status: "failed",
      duration_ms: null,
      error: {
        code: "transcription_failed",
        message: "Speech-to-text provider timed out. You can retry processing.",
      },
      created_at: "2026-11-10T08:30:00Z",
      updated_at: "2026-11-10T08:36:00Z",
    }),
  ],
};

const LINES: Array<[number, number, string]> = [
  [0, 18_000, "Good morning, everyone. Today we're solving two equations at the same time using elimination."],
  [18_000, 46_000, "Here are our equations: x plus y equals ten, and x minus y equals four."],
  [46_000, 79_000, "Look at the y terms. One is plus y, the other is minus y. If we add the equations, the y terms cancel."],
  [79_000, 104_000, "So x plus x is two x, and ten plus four is fourteen. Two x equals fourteen, so x equals seven."],
  [104_000, 131_000, "Now substitute x equals seven back into the first equation: seven plus y equals ten, so y equals three."],
  [131_000, 158_000, "Quick check — can someone tell me why we always substitute back into one of the original equations?"],
  [158_000, 189_000, "Exactly, Sara: to find the second unknown, and then we check our answer in the other equation."],
  [189_000, 226_000, "For homework, try question three, where neither variable cancels straight away."],
];

export function sampleTranscript(recordingId: string): Transcript {
  const segments: TranscriptSegment[] = LINES.map(([start, end, text], index) => ({
    segment_id: `seg_${recordingId}_${String(index).padStart(4, "0")}`,
    recording_id: recordingId,
    index,
    start_ms: start,
    end_ms: end,
    speaker: "Teacher",
    text,
  }));
  return { recording_id: recordingId, language: "en", segments, created_at: "2026-11-14T09:30:00Z" };
}

const evidence = (recordingId: string, index: number, quote: string) => ({
  recording_id: recordingId,
  segment_id: `seg_${recordingId}_${String(index).padStart(4, "0")}`,
  start_ms: LINES[index][0],
  end_ms: LINES[index][1],
  quote,
});

export function sampleSummary(recordingId: string): LessonSummary {
  return {
    recording_id: recordingId,
    summary:
      "Introduced the elimination method for simultaneous linear equations using an example where the y coefficients have opposite signs, then back-substituted to find the second unknown and set homework on a case that needs scaling first.",
    key_points: [
      "Adding the equations eliminates y when its coefficients are opposites.",
      "Solve for the remaining unknown, then substitute back into an original equation.",
      "Check the solution in the other equation.",
    ],
    topics_covered: [
      {
        label: "Elimination by adding equations",
        concept_id: "concept_sle_elimination",
        objective_id: "obj_sle_solve_elimination",
        evidence: [evidence(recordingId, 2, "If we add the equations, the y terms cancel.")],
      },
      {
        label: "Back-substitution",
        concept_id: "concept_sle_back_substitution",
        objective_id: "obj_sle_verify_solution",
        evidence: [evidence(recordingId, 4, "substitute x equals seven back into the first equation")],
      },
    ],
    created_at: "2026-11-14T09:35:00Z",
  };
}

export function sampleFeedback(recordingId: string): TeachingFeedback {
  return {
    recording_id: recordingId,
    observations: [
      {
        observation_id: "obs_sample_coverage",
        kind: "observation",
        category: "coverage",
        text: "Elimination by adding equations was demonstrated step by step with one worked example.",
        objective_id: "obj_sle_solve_elimination",
        evidence: [evidence(recordingId, 2, "If we add the equations, the y terms cancel.")],
      },
      {
        observation_id: "obs_sample_check",
        kind: "observation",
        category: "understanding_checks",
        text: "One understanding check was asked, and a student answered it before the lesson moved on.",
        objective_id: null,
        evidence: [
          evidence(recordingId, 5, "can someone tell me why we always substitute back"),
          evidence(recordingId, 6, "Exactly, Sara"),
        ],
      },
      {
        observation_id: "obs_sample_scaling",
        kind: "suggestion",
        category: "examples",
        text: "Consider adding a worked example where one equation must be multiplied before eliminating — the homework introduces this case, but it was not demonstrated.",
        objective_id: "obj_sle_scale_to_eliminate",
        evidence: [evidence(recordingId, 7, "neither variable cancels straight away")],
      },
      {
        observation_id: "obs_sample_signs",
        kind: "suggestion",
        category: "clarity",
        text: "A brief contrast between adding and subtracting equations may help students who mix up the signs of negative terms.",
        objective_id: null,
        evidence: [],
      },
    ],
    disclaimer:
      "Generated from the transcript only. Suggestions are tentative and may miss context that the recording did not capture.",
    created_at: "2026-11-14T09:38:00Z",
  };
}

export const SAMPLE_CLASS_INSIGHTS: ClassTopicInsights = {
  class_id: CLASS,
  topic_id: TOPIC,
  student_count: 3,
  students_with_attempts: 3,
  misconceptions: [
    {
      misconception_id: "misc_sle_sign_error_negative_term",
      label: "Sign error with a negative term",
      concept_id: "concept_sle_elimination",
      affected_student_ids: ["stu_demo_ali", "stu_demo_sara"],
      occurrences: 3,
      example: { attempt_id: "att_sample_ali_001", step_id: "step_sample_ali_001", expression: "3*x + 2*y = 9" },
    },
    {
      misconception_id: "misc_sle_partial_scaling",
      label: "Scales only some terms",
      concept_id: "concept_sle_scaling",
      affected_student_ids: ["stu_demo_hamza"],
      occurrences: 2,
      example: { attempt_id: "att_sample_hamza_003", step_id: "step_sample_hamza_001", expression: "9*x - 3*y = 3" },
    },
    {
      misconception_id: "misc_sle_incomplete_solution",
      label: "Stops after one unknown",
      concept_id: "concept_sle_back_substitution",
      affected_student_ids: ["stu_demo_sara"],
      occurrences: 1,
      example: { attempt_id: "att_sample_sara_001", step_id: "step_sample_sara_002", expression: "x = 3" },
    },
  ],
  generated_at: "2026-11-17T08:00:00Z",
};

const studentEvidence = (
  studentId: string,
  stats: Pick<StudentTopicEvidence, "attempts_count" | "correct_steps" | "incorrect_steps" | "hints_used">,
  misconceptions: StudentTopicEvidence["misconceptions"],
): StudentTopicEvidence => ({
  student_id: studentId,
  topic_id: TOPIC,
  ...stats,
  misconceptions,
  mastery: null,
  generated_at: "2026-11-17T08:00:00Z",
});

export const SAMPLE_STUDENT_EVIDENCE: Record<string, StudentTopicEvidence> = {
  stu_demo_ali: studentEvidence(
    "stu_demo_ali",
    { attempts_count: 2, correct_steps: 6, incorrect_steps: 2, hints_used: 2 },
    [
      {
        misconception_id: "misc_sle_sign_error_negative_term",
        label: "Sign error with a negative term",
        concept_id: "concept_sle_elimination",
        occurrences: 2,
        last_seen_at: "2026-11-16T15:20:00Z",
        examples: [{ attempt_id: "att_sample_ali_001", step_id: "step_sample_ali_001", expression: "3*x + 2*y = 9" }],
      },
    ],
  ),
  stu_demo_sara: studentEvidence(
    "stu_demo_sara",
    { attempts_count: 3, correct_steps: 9, incorrect_steps: 2, hints_used: 1 },
    [
      {
        misconception_id: "misc_sle_sign_error_negative_term",
        label: "Sign error with a negative term",
        concept_id: "concept_sle_elimination",
        occurrences: 1,
        last_seen_at: "2026-11-15T11:02:00Z",
        examples: [{ attempt_id: "att_sample_sara_002", step_id: "step_sample_sara_004", expression: "4*x + 2*y = 14" }],
      },
      {
        misconception_id: "misc_sle_incomplete_solution",
        label: "Stops after one unknown",
        concept_id: "concept_sle_back_substitution",
        occurrences: 1,
        last_seen_at: "2026-11-15T10:40:00Z",
        examples: [{ attempt_id: "att_sample_sara_001", step_id: "step_sample_sara_002", expression: "x = 3" }],
      },
    ],
  ),
  stu_demo_hamza: studentEvidence(
    "stu_demo_hamza",
    { attempts_count: 3, correct_steps: 8, incorrect_steps: 3, hints_used: 4 },
    [
      {
        misconception_id: "misc_sle_partial_scaling",
        label: "Scales only some terms",
        concept_id: "concept_sle_scaling",
        occurrences: 2,
        last_seen_at: "2026-11-16T16:45:00Z",
        examples: [{ attempt_id: "att_sample_hamza_003", step_id: "step_sample_hamza_001", expression: "9*x - 3*y = 3" }],
      },
    ],
  ),
};

const attempt = (
  id: string,
  question: string,
  s: { steps: number; wrong: number; hints: number; level: number; miscs: string[]; done: boolean; at: string },
) => ({
  attempt_id: id,
  question_id: question,
  topic_id: TOPIC,
  assignment_id: null,
  status: s.done ? ("completed" as const) : ("in_progress" as const),
  steps_submitted: s.steps,
  incorrect_steps: s.wrong,
  hints_used: s.hints,
  max_hint_level_used: s.level,
  misconception_ids: s.miscs,
  started_at: s.at,
  completed_at: s.done ? s.at.replace(/T(\d\d)/, (_, h) => `T${String(Number(h) + 1).padStart(2, "0")}`) : null,
});

export const SAMPLE_ATTEMPT_HISTORY: Record<string, StudentAttemptHistory> = {
  stu_demo_ali: {
    student_id: "stu_demo_ali",
    topic_id: TOPIC,
    attempts: [
      attempt("att_sample_ali_002", "q_sle_002", { steps: 4, wrong: 0, hints: 0, level: 0, miscs: [], done: true, at: "2026-11-16T15:40:00Z" }),
      attempt("att_sample_ali_001", "q_sle_001", { steps: 5, wrong: 2, hints: 2, level: 2, miscs: ["misc_sle_sign_error_negative_term"], done: true, at: "2026-11-16T15:10:00Z" }),
    ],
  },
  stu_demo_sara: {
    student_id: "stu_demo_sara",
    topic_id: TOPIC,
    attempts: [
      attempt("att_sample_sara_003", "q_sle_003", { steps: 5, wrong: 0, hints: 0, level: 0, miscs: [], done: true, at: "2026-11-15T11:30:00Z" }),
      attempt("att_sample_sara_002", "q_sle_002", { steps: 4, wrong: 1, hints: 1, level: 1, miscs: ["misc_sle_sign_error_negative_term"], done: true, at: "2026-11-15T11:00:00Z" }),
      attempt("att_sample_sara_001", "q_sle_001", { steps: 2, wrong: 1, hints: 0, level: 0, miscs: ["misc_sle_incomplete_solution"], done: true, at: "2026-11-15T10:35:00Z" }),
    ],
  },
  stu_demo_hamza: {
    student_id: "stu_demo_hamza",
    topic_id: TOPIC,
    attempts: [
      attempt("att_sample_hamza_003", "q_sle_003", { steps: 3, wrong: 2, hints: 3, level: 3, miscs: ["misc_sle_partial_scaling"], done: false, at: "2026-11-16T16:40:00Z" }),
      attempt("att_sample_hamza_002", "q_sle_002", { steps: 4, wrong: 0, hints: 0, level: 0, miscs: [], done: true, at: "2026-11-16T16:10:00Z" }),
      attempt("att_sample_hamza_001", "q_sle_001", { steps: 5, wrong: 1, hints: 1, level: 1, miscs: [], done: true, at: "2026-11-16T15:55:00Z" }),
    ],
  },
};

export const SAMPLE_ASSIGNMENTS: RevisionAssignmentList = {
  assignments: [
    {
      assignment_id: "asg_sample_ali",
      teacher_id: TEACHER,
      class_id: CLASS,
      student_id: "stu_demo_ali",
      topic_id: TOPIC,
      target: { type: "practice", question_ids: ["q_sle_001", "q_sle_003"], lesson_id: null },
      focus_misconception_id: "misc_sle_sign_error_negative_term",
      note: "Watch the signs when you add the equations.",
      status: "assigned",
      created_at: "2026-11-16T17:00:00Z",
      updated_at: "2026-11-16T17:00:00Z",
    },
    {
      assignment_id: "asg_sample_hamza",
      teacher_id: TEACHER,
      class_id: CLASS,
      student_id: "stu_demo_hamza",
      topic_id: TOPIC,
      target: { type: "lesson", question_ids: [], lesson_id: "lesson_sle_elimination_intro" },
      focus_misconception_id: "misc_sle_partial_scaling",
      note: null,
      status: "in_progress",
      created_at: "2026-11-16T17:02:00Z",
      updated_at: "2026-11-17T07:45:00Z",
    },
  ],
};

export function sampleRosterEvidence(studentIds: string[]): Record<string, StudentTopicEvidence> {
  return Object.fromEntries(
    studentIds.filter((id) => SAMPLE_STUDENT_EVIDENCE[id]).map((id) => [id, SAMPLE_STUDENT_EVIDENCE[id]]),
  );
}

export function sampleAttemptHistory(studentId: string): StudentAttemptHistory {
  return SAMPLE_ATTEMPT_HISTORY[studentId] ?? { student_id: studentId, topic_id: TOPIC, attempts: [] };
}
