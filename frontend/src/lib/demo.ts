/**
 * Seeded IDs shared by every module (see backend/seed/). The prototype has no login;
 * a role switcher using GET /api/v1/dev/identities replaces these later (S01 adds auth).
 */
export const DEMO = {
  topicId: "topic_simultaneous_linear_equations",
  lessonId: "lesson_sle_elimination_intro",
  studentId: "stu_demo_ali",
  teacherId: "tch_demo_khan",
  classId: "cls_demo_grade10",
} as const;
