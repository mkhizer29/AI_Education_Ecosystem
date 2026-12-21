import { describe, expect, it } from "vitest";

import type { PaperQuestion } from "@/lib/api/types";

import {
  answeredCount,
  changedAnswers,
  clampPage,
  describeSource,
  questionForMarks,
  questionForPage,
  questionsOnPage,
  zoomIn,
  zoomOut,
} from "../paper-state";

const q = (n: number, page: number): PaperQuestion => ({
  paper_question_id: `pq_test_${n}`,
  number: String(n),
  page,
  marks: 3,
  question_id: null,
  topic_id: null,
  prompt: null,
  prompt_latex: null,
  region: null,
});
const QUESTIONS = [q(1, 2), q(2, 2), q(3, 4)];

describe("paper-state", () => {
  it("keeps pages inside the paper", () => {
    expect(clampPage(0, 3)).toBe(1);
    expect(clampPage(7, 3)).toBe(3);
    expect(clampPage(Number.NaN, 3)).toBe(1);
    expect(clampPage(2.4, 3)).toBe(2);
  });

  it("steps zoom within its limits", () => {
    expect(zoomIn(100)).toBe(125);
    expect(zoomOut(100)).toBe(75);
    expect(zoomIn(300)).toBe(300);
    expect(zoomOut(50)).toBe(50);
    expect(zoomIn(110)).toBe(125);
  });

  it("maps questions to pages", () => {
    expect(questionsOnPage(QUESTIONS, 2).map((x) => x.number)).toEqual(["1", "2"]);
    expect(questionForPage(QUESTIONS, 1)).toBeNull(); // cover page
    expect(questionForPage(QUESTIONS, 3)?.number).toBe("2"); // continues question 2
    expect(questionForPage(QUESTIONS, 4)?.number).toBe("3");
  });

  it("works out which question a page's marks belong to", () => {
    const withRegions = [
      { ...q(1, 2), region: { top: 0.05, bottom: 0.45 } },
      { ...q(2, 2), region: { top: 0.46, bottom: 0.8 } },
      q(3, 4),
    ];
    expect(questionForMarks(withRegions, 2, [[100, 300], [200, 320]], 1414)?.number).toBe("1");
    expect(questionForMarks(withRegions, 2, [[100, 900]], 1414)?.number).toBe("2");
    expect(questionForMarks(withRegions, 4, [[1, 1]], 1414)?.number).toBe("3"); // only one on the page
    expect(questionForMarks(QUESTIONS, 2, [[1, 1]], 1414)).toBeNull(); // two questions, no regions
  });

  it("sends only changed answers, and clears blanked ones", () => {
    const saved = { pq_a: "x = 3", pq_b: "y = 1" };
    const drafts = { pq_a: "x = 3", pq_b: "   ", pq_c: "new" };
    expect(changedAnswers(drafts, saved)).toEqual([
      { paper_question_id: "pq_b", text: "" },
      { paper_question_id: "pq_c", text: "new" },
    ]);
    expect(changedAnswers(saved, saved)).toEqual([]);
    expect(answeredCount(drafts)).toBe(2);
  });

  it("describes where a paper comes from", () => {
    expect(describeSource({ kind: "original", attribution: "Team", license: null, permission_reference: null }).badge).toBe(
      "Original paper",
    );
    const licensed = describeSource({
      kind: "licensed",
      attribution: "Board",
      license: "CC BY 4.0",
      permission_reference: "ref",
    });
    expect(licensed).toEqual({ badge: "Licensed paper", detail: "© Board · CC BY 4.0" });
  });
});
