import type { Paper, PaperQuestion } from "@/lib/api/types";

import { MathExpr } from "../ui/math";
import { questionsOnPage } from "./paper-state";

/**
 * A page of an exam-style paper built from curriculum questions (`structured` format), laid out
 * like a printed paper. Zoom scales the page and its type together.
 */
export function StructuredPage({
  paper,
  pageNumber,
  zoom,
  availableWidth,
  focus,
  onSelect,
}: {
  paper: Paper;
  pageNumber: number;
  zoom: number;
  availableWidth: number;
  focus: PaperQuestion | null;
  onSelect: (question: PaperQuestion) => void;
}) {
  const width = Math.max(280, ((availableWidth || 720) * zoom) / 100);
  const fontSize = Math.max(10, (width / 720) * 16);
  const questions = questionsOnPage(paper.questions, pageNumber);

  return (
    <article
      aria-label={`Page ${pageNumber} of the paper`}
      className="relative mx-auto flex flex-col bg-white text-neutral-900 shadow-lift ring-1 ring-black/5"
      style={{ width, minHeight: width * 1.414, fontSize, padding: "2.5em 3em" }}
    >
      {pageNumber === 1 && (
        <header className="mb-[1.5em] border-b border-neutral-300 pb-[1em]">
          <p className="text-[0.7em] font-bold tracking-[0.12em] text-neutral-500 uppercase">
            {paper.series}
          </p>
          <h2 className="mt-[0.2em] text-[1.6em] font-extrabold">{paper.title}</h2>
          {paper.instructions.length > 0 && (
            <ul className="mt-[0.8em] list-disc space-y-[0.2em] pl-[1.2em] text-[0.85em]">
              {paper.instructions.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          )}
        </header>
      )}

      <ol className="flex-1 space-y-[2em]">
        {questions.map((q) => {
          const focused = focus?.paper_question_id === q.paper_question_id;
          return (
            <li key={q.paper_question_id}>
              <button
                type="button"
                onClick={() => onSelect(q)}
                className={`w-full rounded-[0.6em] p-[0.6em] text-left transition ${
                  focused ? "bg-brand-50 ring-2 ring-brand-500/70" : "hover:bg-neutral-50"
                }`}
              >
                <span className="flex items-start gap-[0.8em]">
                  <span className="font-bold">{q.number}</span>
                  <span className="flex-1">
                    <span className="block">{q.prompt}</span>
                    {q.prompt_latex && (
                      <MathExpr latex={q.prompt_latex} display className="mt-[0.5em]" />
                    )}
                  </span>
                  <span className="font-bold">[{q.marks}]</span>
                </span>
                <span aria-hidden className="mt-[1.2em] block space-y-[1.4em] pl-[1.6em]">
                  {[0, 1, 2].map((line) => (
                    <span key={line} className="block border-b border-dotted border-neutral-400" />
                  ))}
                </span>
              </button>
            </li>
          );
        })}
      </ol>

      <footer className="mt-[2em] flex justify-between border-t border-neutral-300 pt-[0.6em] text-[0.65em] text-neutral-500">
        <span>{paper.source.kind === "original" ? "Original practice paper" : paper.source.attribution}</span>
        <span>
          Page {pageNumber} of {paper.page_count}
        </span>
      </footer>
    </article>
  );
}
