/**
 * Display helpers for typed working in the `plain` format (`2*x + y = 10`). These only make
 * the text easier to read — they never decide whether a step is right. Checking is done by the
 * P13 step checker on the server, which reads the plain `expression`, not this LaTeX.
 */

export const MAX_STEP_LENGTH = 500; // SubmitStepRequest.expression max_length

/** Best-effort LaTeX for previewing a plain step; falls back to the raw text when unsure. */
export function plainToLatex(plain: string): string {
  const text = plain.trim();
  if (!text || !/^[0-9a-zA-Z\s+\-*/^().=,;]+$/.test(text)) return "";
  return text
    .replace(/\*\*/g, "^")
    .replace(/\^\s*\(([^()]*)\)/g, "^{$1}")
    .replace(/\^\s*(-?\d+(?:\.\d+)?|[a-zA-Z])/g, "^{$1}")
    .replace(/(\d)\s*\*\s*([a-zA-Z(])/g, "$1$2") // 2*x -> 2x
    .replace(/\*/g, " \\times ")
    .replace(/\band\b/g, ",\\;")
    .replace(/;/g, ",\\;")
    .replace(/\s+/g, " ");
}

/** Gentle, non-blocking format tips shown while typing (the server still decides). */
export function formatTip(plain: string): string | null {
  const text = plain.trim();
  if (!text) return null;
  if (text.length > MAX_STEP_LENGTH) return `Keep a step under ${MAX_STEP_LENGTH} characters.`;
  if (!text.includes("=")) return "Write each step as an equation with =, for example 3x = 12.";
  if (/[^0-9a-zA-Z\s+\-*/^().=,;]/.test(text)) {
    return "Use + − * / ^ and brackets; other symbols can't be checked.";
  }
  return null;
}
