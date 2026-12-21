/**
 * Cutting in while the tutor talks (FYP-21): the pure parts, kept apart so they can be tested.
 *
 * - `localCommand`: "wait", "carry on", "say that again" are handled at once in the browser,
 *   with no round trip, because they only steer the playback.
 * - `isEcho`: with the microphone open while the tutor speaks, the browser can hear the tutor
 *   through the speakers. Words that are mostly the line being said right now are the tutor's
 *   own voice, not the student, and never stop it.
 */

export type LocalCommand = "pause" | "resume" | "repeat";

const PAUSE = /^(?:wait|stop|pause|hold on|hang on|one (?:sec|second|moment)|shh+)(?:\s+(?:a (?:sec|second|moment|minute)|please|there))*[.!]?$/i;
const RESUME = /^(?:(?:ok(?:ay)?|right|alright)[, ]+)?(?:continue|carry on|go on|keep going|resume|go ahead)(?:\s+please)?[.!]?$/i;
const REPEAT = /^(?:(?:can you |could you )?(?:say|repeat) (?:that|it) again|repeat(?: that)?|again|pardon|sorry\??|what did you say)(?:\s+please)?[.!?]?$/i;

/** A short spoken or typed command that only steers playback, or null for anything else. */
export function localCommand(text: string): LocalCommand | null {
  const t = text.trim().replace(/\s+/g, " ");
  if (PAUSE.test(t)) return "pause";
  if (RESUME.test(t)) return "resume";
  if (REPEAT.test(t)) return "repeat";
  return null;
}

const words = (text: string) =>
  text
    .toLowerCase()
    .replace(/\$[^$]*\$/g, " ")
    .match(/[a-z0-9']+/g) ?? [];

/**
 * True when what the microphone heard is (mostly) the tutor's own line: at least 60% of its words
 * are in the line being said. One or two words are only treated as an echo when they all are.
 */
export function isEcho(heard: string, spoken: string): boolean {
  const said = new Set(words(spoken));
  const got = words(heard);
  if (got.length === 0 || said.size === 0) return false;
  const inLine = got.filter((w) => said.has(w)).length;
  return got.length <= 2 ? inLine === got.length : inLine / got.length >= 0.6;
}

/** Enough was heard to be sure the student is talking (not a cough or a stray word). */
export function isBargeIn(heard: string, spoken: string): boolean {
  return words(heard).length >= 2 && !isEcho(heard, spoken);
}
