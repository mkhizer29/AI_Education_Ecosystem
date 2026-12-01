import { describe, expect, it } from "vitest";

import type { TutorQuestion } from "@/lib/api/types";

import {
  isTwoWay,
  looksLikeEquation,
  numberAnswer,
  pointAnswer,
  previewLatex,
  questionText,
  readNumber,
  valuesAnswer,
  widgetFor,
  withoutOptions,
} from "../answer-format";

const question = (over: Partial<TutorQuestion> = {}): TutorQuestion => ({
  question_id: "tq_0000000000000001",
  unit_id: "unit_x",
  prompt: "Which one?",
  prompt_speech: "Which one?",
  answer_format: "free_text",
  variables: [],
  choices: [],
  difficulty: "easy",
  attempt: 1,
  asked_at: "2026-12-01T09:00:00Z",
  ...over,
});

describe("widgetFor", () => {
  it.each([
    [{ answer_format: "choice", choices: ["yes", "no"] }, "true_false"],
    [{ answer_format: "choice", choices: ["False", "True"] }, "true_false"],
    [{ answer_format: "choice", choices: ["a", "b", "c"] }, "choice"],
    [{ answer_format: "number" }, "number"],
    [{ answer_format: "equation" }, "equation"],
    [{ answer_format: "values" }, "values"],
    [{ answer_format: "free_text" }, "short_text"],
  ] as [Partial<TutorQuestion>, string][])("derives a widget for older sessions %#", (over, kind) => {
    expect(widgetFor(question(over))).toBe(kind);
  });

  it("uses what the server says, and falls back when a picture question has no picture", () => {
    const interaction = { kind: "graph_point" as const, allow_working: false, targets: [], visual: null };
    expect(widgetFor(question({ answer_format: "values", interaction: { ...interaction } }))).toBe("values");
    expect(
      widgetFor(question({ answer_format: "values", interaction: { ...interaction, visual: { type: "plot_function" } } })),
    ).toBe("graph_point");
  });
});

describe("question wording", () => {
  it("leaves out the option list (the options are buttons)", () => {
    const q = question({ prompt: "Where?\nA. Nucleus\nB. Mitochondria", choices: ["Nucleus", "Mitochondria"] });
    expect(questionText(q)).toBe("Where?");
    expect(withoutOptions("Spill. Where? A. Nucleus B. Mitochondria", q.choices!)).toBe("Spill. Where?");
    expect(withoutOptions("A. Nucleus is a great word", q.choices!)).toBe("A. Nucleus is a great word");
  });
  it("recognises two-way choices in any order", () => {
    expect(isTwoWay(["No", "Yes"])).toBe(true);
    expect(isTwoWay(["Yes", "No", "Maybe"])).toBe(false);
  });
});

describe("what is sent to the tutor", () => {
  it.each([
    ["3", "3"],
    [" −4 ", "-4"],
    ["+2.5", "2.5"],
    ["1,200", "1200"],
    ["3 / 4", "3/4"],
    ["three", null],
    ["", null],
    ["2x", null],
  ])("reads the number %j", (text, value) => expect(readNumber(text)).toBe(value));

  it("names the unknown when there is exactly one", () => {
    expect(numberAnswer("3", ["y"])).toBe("y = 3");
    expect(numberAnswer("y = −3", ["y"])).toBe("y = -3");
    expect(numberAnswer("12", [])).toBe("12");
    expect(numberAnswer("lots", ["y"])).toBeNull();
  });

  it("sends a partly filled answer, but never a wrong-looking one", () => {
    expect(valuesAnswer({ x: "3", y: "1" }, ["x", "y"])).toBe("x = 3, y = 1");
    expect(valuesAnswer({ x: "3" }, ["x", "y"])).toBe("x = 3");
    expect(valuesAnswer({ x: "3", y: "abc" }, ["x", "y"])).toBeNull();
    expect(valuesAnswer({}, ["x", "y"])).toBeNull();
  });

  it("needs two sides for an equation", () => {
    expect(looksLikeEquation("2x = 14")).toBe(true);
    expect(looksLikeEquation("2x + 14")).toBe(false);
    expect(looksLikeEquation("2x =")).toBe(false);
    expect(looksLikeEquation("x = y = 2")).toBe(false);
  });

  it("formats a clicked point", () => expect(pointAnswer({ x: -2, y: 5 })).toBe("x = -2, y = 5"));
  it("previews typed maths without throwing on odd input", () => {
    expect(previewLatex("x/2 = 3*y")).toBe("\\frac{x}{2} = 3\\times y");
    expect(() => previewLatex("\\^%$#{")).not.toThrow();
  });
});
