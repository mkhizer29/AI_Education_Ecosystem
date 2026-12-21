"use client";

import { CircleAlert, Sparkles } from "lucide-react";

import type { EvidenceRef, Recording, TeacherAnswer } from "@/lib/api/types";
import { EvidenceChip } from "../components/evidence-chip";
import { askRecordingQuestion } from "../lib/teacher-api";
import { useTeacherWorkspace } from "../lib/teacher-context";
import { processingMessage } from "../recordings/processing-state";
import { ProcessControl } from "../recordings/recording-detail";
import { ChatFrame } from "./chat-frame";
import { canAsk, SUGGESTIONS } from "./ta-state";

/** Virtual TA conversation about one recording (POST …/questions → TeacherAnswer, P09). */
export function TAChat({
  recording,
  onJump,
  onProcessStarted,
}: {
  recording: Recording;
  onJump?: (evidence: EvidenceRef) => void;
  onProcessStarted?: (recording: Recording) => void;
}) {
  const { teacherId } = useTeacherWorkspace();
  const ready = canAsk(recording.status);

  return (
    <ChatFrame<TeacherAnswer>
      historyKey={recording.recording_id}
      inputId={`ta-input-${recording.recording_id}`}
      inputLabel="Ask the Virtual TA about this lesson"
      placeholder={ready ? "Ask about what you taught… (English, Roman Urdu or اردو)" : "Process this lesson to ask questions"}
      thinkingLabel="The Virtual TA is reading the transcript…"
      footnote="Each question is answered on its own from the recording (earlier messages aren't used)."
      ready={ready}
      notReady={
        <div className="flex flex-col items-center px-2 py-8 text-center" data-testid="ta-not-ready">
          <span className="grid size-16 place-items-center rounded-3xl bg-brand-100 text-brand-600 ring-1 ring-brand-200">
            <Sparkles className="size-7" aria-hidden />
          </span>
          <p className="mt-5 font-display text-xl font-medium text-ink">The Virtual TA needs a processed lesson</p>
          <p className="mt-1 max-w-md text-sm text-ink-muted">
            It answers only from this recording&apos;s transcript. {processingMessage(recording)}
          </p>
          {onProcessStarted && (
            <div className="mt-5">
              <ProcessControl recording={recording} onStarted={onProcessStarted} />
            </div>
          )}
        </div>
      }
      intro={{
        title: "Ask about this lesson",
        text: `Answers come only from the transcript of “${recording.title}”, with timestamps. Ask in English, Roman Urdu or Urdu, and the assistant says so when the recording doesn't contain the answer.`,
      }}
      suggestions={SUGGESTIONS}
      send={(question) => askRecordingQuestion(recording.recording_id, { teacher_id: teacherId, question })}
      renderAnswer={(answer) => (
        <>
          {!answer.answerable && (
            <p className="mb-2 inline-flex items-center gap-1.5 rounded-full bg-amber-50 px-2.5 py-1 text-xs font-medium text-amber-800">
              <CircleAlert className="size-3.5" aria-hidden />
              Not found in this recording
            </p>
          )}
          <p dir="auto" className="text-[15px] leading-relaxed break-words whitespace-pre-line text-ink">
            {answer.answer}
          </p>
          {answer.evidence.length > 0 && (
            <div className="mt-3 border-t border-brand-100 pt-3">
              <p className="text-[11px] font-semibold tracking-wide text-ink-soft uppercase">Sources in the recording</p>
              <div className="mt-2 flex flex-wrap gap-2">
                {answer.evidence.map((e) => (
                  <EvidenceChip key={`${e.segment_id}-${e.start_ms}`} evidence={e} onJump={onJump} />
                ))}
              </div>
            </div>
          )}
        </>
      )}
    />
  );
}
