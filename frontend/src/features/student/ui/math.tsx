import katex from "katex";
import type { ReactNode } from "react";
import "katex/dist/katex.min.css";

/**
 * Mathematical rendering for the student UI (KaTeX). Used for curriculum LaTeX now and for
 * instructor messages (`text` may contain inline `$...$`) and whiteboard `write_math`
 * actions in P02/P04. Invalid LaTeX renders as red source text instead of throwing.
 */
function render(latex: string, displayMode: boolean): string {
  return katex.renderToString(latex, {
    displayMode,
    throwOnError: false,
    strict: "ignore",
    trust: false,
    output: "htmlAndMathml",
  });
}

/** A single LaTeX expression. */
export function MathExpr({
  latex,
  display = false,
  className = "",
}: {
  latex: string;
  display?: boolean;
  className?: string;
}) {
  const Tag = display ? "div" : "span";
  return <Tag className={className} dangerouslySetInnerHTML={{ __html: render(latex, display) }} />;
}

const MATH_SEGMENT = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g;

/** Prose with inline `$...$` (and display `$$...$$`) math, as sent by the instructor API. */
export function MathText({ text, className = "" }: { text: string; className?: string }) {
  const parts: ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(MATH_SEGMENT)) {
    const index = match.index ?? 0;
    if (index > last) parts.push(text.slice(last, index));
    const [, display, inline] = match;
    parts.push(
      <MathExpr key={index} latex={display ?? inline ?? ""} display={display !== undefined} />,
    );
    last = index + match[0].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return <span className={`whitespace-pre-wrap ${className}`}>{parts}</span>;
}
