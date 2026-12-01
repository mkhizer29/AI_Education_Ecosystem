import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { CHARACTER_STATES, characterState, type CharacterInputs } from "../character-state";
import { SvgTutor } from "../svg-tutor";

const base: CharacterInputs = {
  playing: false,
  paused: false,
  talking: false,
  cue: "idle",
  micOpen: false,
  sending: false,
  verdict: null,
  move: null,
  lessonState: null,
};
const at = (over: Partial<CharacterInputs>) => characterState({ ...base, ...over });

describe("characterState: the character reacts to lesson events", () => {
  it("follows the beat being played", () => {
    expect(at({ playing: true, talking: true, cue: "explain" })).toBe("speaking");
    expect(at({ playing: true, talking: true, cue: "write" })).toBe("writing");
    expect(at({ playing: true, cue: "point" })).toBe("pointing");
    expect(at({ playing: true, cue: "think" })).toBe("thinking");
    expect(at({ playing: true, cue: "celebrate" })).toBe("happy");
    expect(at({ playing: true, cue: "wave" })).toBe("happy");
  });

  it("is happy after a correct answer and encouraging after a wrong one", () => {
    expect(at({ playing: true, cue: "encourage", verdict: "correct" })).toBe("happy");
    expect(at({ playing: true, cue: "encourage", verdict: "incorrect" })).toBe("encouraging");
  });

  it("listens while the microphone is open, thinks while a reply is on its way", () => {
    expect(at({ micOpen: true, playing: true, cue: "write" })).toBe("listening");
    expect(at({ sending: true })).toBe("thinking");
  });

  it("waits attentively for an answer, is confused when it couldn't read one, happy at the recap", () => {
    expect(at({ lessonState: "WAIT_FOR_ANSWER" })).toBe("listening");
    expect(at({ move: "clarify" })).toBe("confused");
    expect(at({ playing: true, cue: "listen", move: "clarify" })).toBe("confused");
    expect(at({ lessonState: "RECAP" })).toBe("happy");
    expect(at({})).toBe("idle");
  });

  it("goes quiet and listens when the student presses Wait", () => {
    expect(at({ playing: true, paused: true, talking: true, cue: "write" })).toBe("listening");
  });
});

describe("SvgTutor renders every state", () => {
  it.each(CHARACTER_STATES)("%s", (state) => {
    const { container } = render(<SvgTutor state={state} talking={state === "speaking"} />);
    const svg = container.querySelector("svg.tutor-svg")!;
    expect(svg.getAttribute("data-state")).toBe(state);
    expect(svg.getAttribute("data-talking")).toBe(state === "speaking" ? "true" : "false");
    expect(svg.getAttribute("aria-label")).toBeTruthy();
  });

  it("only animates the mouth while talking in a speaking pose", () => {
    const { container } = render(<SvgTutor state="thinking" talking />);
    expect(container.querySelector("svg")!.getAttribute("data-talking")).toBe("false");
  });
});
