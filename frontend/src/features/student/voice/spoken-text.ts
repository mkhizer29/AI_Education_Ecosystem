import type { ChatMessage } from "@/lib/api/types";

/**
 * What to read aloud for a message. Instructor messages carry `speech_text` (plain words,
 * produced and validated by the backend in P02) — that is always preferred. Only when it is
 * missing is the chat `text` cleaned here, so raw LaTeX is never read out.
 */
export function spokenTextFor(message: Pick<ChatMessage, "text" | "speech_text">): string {
  const speech = message.speech_text?.trim();
  if (speech) return speech;
  return cleanForSpeech(message.text);
}

const LATEX_WORDS: [RegExp, string][] = [
  [/\\left|\\right/g, ""],
  [/\\(?:times|cdot)/g, " times "],
  [/\\div/g, " divided by "],
  [/\\pm/g, " plus or minus "],
  [/\\(?:quad|qquad|,|;)/g, ", "],
  [/\\text\{([^{}]*)\}/g, " $1 "],
  [/\\sqrt\{([^{}]*)\}/g, " the square root of $1 "],
  [/\\frac\{([^{}]*)\}\{([^{}]*)\}/g, " $1 over $2 "],
  [/\^\{2\}|\^2(?!\d)/g, " squared "],
  [/\^\{([^{}]*)\}|\^(\w)/g, " to the power $1$2 "],
  [/=/g, " equals "],
  [/\+/g, " plus "],
  [/([\w)}\s])-(?=[\w({\s\\])/g, "$1 minus "],
  [/^\s*-/g, " negative "],
  [/\\[a-zA-Z]+/g, " "],
  [/[{}]/g, " "],
];

export function latexToWords(latex: string): string {
  let out = latex;
  for (const [pattern, replacement] of LATEX_WORDS) out = out.replace(pattern, replacement);
  return out.replace(/\s+/g, " ").trim();
}

export function cleanForSpeech(text: string): string {
  return text
    .replace(/\$\$([^$]+)\$\$|\$([^$\n]+)\$/g, (_, display: string, inline: string) =>
      latexToWords(display ?? inline ?? ""),
    )
    .replace(/[*_`#>|$\\]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
