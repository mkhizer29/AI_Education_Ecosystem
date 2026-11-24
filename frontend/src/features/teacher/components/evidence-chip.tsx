"use client";

import { Clock } from "lucide-react";

import type { EvidenceRef } from "@/lib/api/types";
import { formatRange } from "../lib/format";

/** Timestamp evidence for a teaching claim. Clickable when the transcript can be shown. */
export function EvidenceChip({
  evidence,
  onJump,
  showQuote = true,
}: {
  evidence: EvidenceRef;
  onJump?: (evidence: EvidenceRef) => void;
  showQuote?: boolean;
}) {
  const label = formatRange(evidence.start_ms, evidence.end_ms);
  const content = (
    <>
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-brand-100 px-2 py-0.5 font-mono text-[11px] font-semibold text-brand-700">
        <Clock className="size-3" aria-hidden />
        {label}
      </span>
      {showQuote && evidence.quote && (
        <span dir="auto" className="truncate text-[13px] text-ink-muted italic" title="Verbatim from the original transcription">
          “{evidence.quote}”
        </span>
      )}
    </>
  );
  const classes =
    "flex max-w-full items-center gap-2 rounded-full border border-brand-100 bg-white py-1 pr-3 pl-1 text-left";

  if (!onJump) return <span className={classes}>{content}</span>;
  return (
    <button
      type="button"
      onClick={() => onJump(evidence)}
      className={`${classes} transition hover:border-brand-300 hover:bg-brand-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-500`}
      aria-label={`Show transcript at ${label}${evidence.quote ? `: ${evidence.quote}` : ""}`}
    >
      {content}
    </button>
  );
}
