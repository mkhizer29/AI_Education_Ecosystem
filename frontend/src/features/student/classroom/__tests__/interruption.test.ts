import { describe, expect, it } from "vitest";

import { isBargeIn, isEcho, localCommand } from "../interruption";

describe("cutting in", () => {
  it("handles playback commands locally, and nothing else", () => {
    expect(localCommand("wait")).toBe("pause");
    expect(localCommand("Hold on a sec")).toBe("pause");
    expect(localCommand("okay, carry on")).toBe("resume");
    expect(localCommand("go on please")).toBe("resume");
    expect(localCommand("say that again")).toBe("repeat");
    expect(localCommand("sorry?")).toBe("repeat");
    expect(localCommand("wait, what is DNA?")).toBeNull();
    expect(localCommand("stop using the nucleus example")).toBeNull();
  });

  it("ignores the tutor's own voice coming back through the microphone", () => {
    const line = "This is the nucleus. It contains DNA, the genetic material that controls the cell.";
    expect(isEcho("it contains DNA the genetic material", line)).toBe(true);
    expect(isEcho("nucleus", line)).toBe(true);
    expect(isEcho("why does it need DNA though", line)).toBe(false);
    expect(isBargeIn("it contains DNA the genetic", line)).toBe(false);
    expect(isBargeIn("hang on why", line)).toBe(true);
    expect(isBargeIn("um", line)).toBe(false); // one stray word is not enough
  });
});
