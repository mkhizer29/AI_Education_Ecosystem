/**
 * Sentence-by-sentence delivery for the browser's voice (Smooth mode). The browser can't act, but
 * it can change pitch, speed and loudness per utterance, which is enough to stop a line sounding
 * like one flat reading: questions rise, exclamations lift, a gossip's hook is drawn out,
 * disbelief jumps up, a reveal after a "..." slows down. Mirrors the backend's speech direction
 * (backend/app/domains/speech/direction.py) for the engines that can really perform.
 */

export type SentenceShape = { rate: number; pitch: number; volume: number };

const PLAIN: SentenceShape = { rate: 1, pitch: 0, volume: 1 };
const INITIALISMS = new Set(["DNA", "RNA", "ATP", "IGCSE", "GCSE", "USA", "CEO", "VIP"]);
const SECRET = /^(girl|okay,? (come closer|listen)|psst|between (us|you and me)|you didn'?t get this|now listen|so,? (here'?s|there'?s) )/i;
const DISBELIEF = /\?!|!\?|^(excuse me|what|wait,? what|hold on)\b/i;
const SUSPENSE = /\b(plot twist|guess (who|what)|here'?s where it gets|wait for it|you'?d think)\b|\.\.\.|…/i;

function shouted(sentence: string): boolean {
  return (sentence.match(/\b[A-Z]{3,}\b/g) ?? []).some((w) => !INITIALISMS.has(w));
}

/** How one sentence should differ from the personality's normal browser voice. */
export function shapeSentence(sentence: string, personality: string, tone = "neutral"): SentenceShape {
  const s = sentence.trim();
  const acted = personality === "juicy_gossip" || personality === "playful_savage";
  if (acted && DISBELIEF.test(s)) return { rate: 1.06, pitch: 0.22, volume: 1 };
  if (personality === "juicy_gossip" && SECRET.test(s)) return { rate: 0.94, pitch: 0.08, volume: 1 }; // a drawn-out hook, not a whisper
  if (acted && SUSPENSE.test(s)) return { rate: 0.9, pitch: 0.04, volume: 0.9 };
  if (shouted(s) || s.endsWith("!")) {
    const lift = tone === "celebrating" ? 0.18 : 0.12;
    return { rate: 1.06, pitch: personality === "professional_teacher" ? 0.04 : lift, volume: 1 };
  }
  if (s.endsWith("?")) return { rate: 0.98, pitch: 0.1, volume: 1 };
  return PLAIN;
}

/** Split a line into sentences (keeps every character, in order). */
export function sentences(text: string): string[] {
  return text.replace(/\s+/g, " ").trim().match(/[^.!?…]+(?:[.!?…]+|$)\s*/g)?.map((s) => s.trim()).filter(Boolean) ?? [];
}
