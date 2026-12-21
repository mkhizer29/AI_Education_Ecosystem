/**
 * The tutor character's visual state, derived from what the lesson is doing.
 *
 * This is the only link between the lesson engine and the character: renderers (the SVG tutor
 * today, a 3D avatar later) receive a `CharacterState` and never read lesson data themselves.
 * States change because of lesson events (a line being said, a line being written, an answer
 * being judged, the microphone opening), never on a random timer.
 */

export const CHARACTER_STATES = [
  "idle",
  "speaking",
  "writing",
  "pointing",
  "thinking",
  "listening",
  "happy",
  "encouraging",
  "confused",
] as const;

export type CharacterState = (typeof CHARACTER_STATES)[number];

export type CharacterInputs = {
  /** A tutor turn is being played (speech and board writing). */
  playing: boolean;
  /** The student pressed Wait during playback. */
  paused: boolean;
  /** The current beat is being spoken or read out. */
  talking: boolean;
  /** Cue of the current event: wave, explain, write, point, think, celebrate, encourage, listen. */
  cue: string;
  /** The student's microphone is open. */
  micOpen: boolean;
  /** The student's message was sent and the tutor's reply hasn't arrived yet. */
  sending: boolean;
  /** Verdict on the student's last answer (from the latest turn), if any. */
  verdict: string | null;
  /** The latest turn's move (e.g. "clarify" when the tutor couldn't read the answer). */
  move: string | null;
  /** The latest turn's lesson state (WAIT_FOR_ANSWER, RECAP, ...). */
  lessonState: string | null;
};

export function characterState(i: CharacterInputs): CharacterState {
  if (i.micOpen) return "listening";
  if (i.sending) return "thinking";
  if (i.playing && !i.paused) {
    switch (i.cue) {
      case "write":
        return "writing";
      case "point":
        return "pointing";
      case "think":
        return "thinking";
      case "celebrate":
      case "wave":
        return "happy";
      case "encourage":
        return i.verdict === "correct" ? "happy" : "encouraging";
      case "listen":
        return i.move === "clarify" ? "confused" : "listening";
      default:
        return i.talking ? "speaking" : "idle";
    }
  }
  if (i.paused) return "listening";
  if (i.move === "clarify") return "confused";
  if (i.lessonState === "RECAP") return "happy";
  if (i.lessonState === "WAIT_FOR_ANSWER") return "listening";
  return "idle";
}

/** What the speech bubble under the character should say for a state (screen readers too). */
export const STATE_LABEL: Record<CharacterState, string> = {
  idle: "Ready",
  speaking: "Explaining",
  writing: "Writing on the board",
  pointing: "Pointing at the board",
  thinking: "Thinking",
  listening: "Listening",
  happy: "Pleased",
  encouraging: "Encouraging you",
  confused: "Not sure what you meant",
};
