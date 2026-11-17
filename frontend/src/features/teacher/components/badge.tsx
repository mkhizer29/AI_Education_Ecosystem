import { FlaskConical } from "lucide-react";
import type { ReactNode } from "react";

import type { RecordingStatus } from "@/lib/api/types";
import { isProcessing, RECORDING_STATUS_LABEL } from "../lib/format";

type Tone = "lilac" | "neutral" | "success" | "danger" | "info";

const tones: Record<Tone, string> = {
  lilac: "bg-lilac-100 text-lilac-700",
  neutral: "bg-[#f1eff6] text-ink-muted",
  success: "bg-emerald-50 text-emerald-700",
  danger: "bg-rose-50 text-rose-700",
  info: "bg-sky-50 text-sky-700",
};

export function Badge({
  tone = "lilac",
  children,
  icon,
  className = "",
}: {
  tone?: Tone;
  children: ReactNode;
  icon?: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${tones[tone]} ${className}`}
    >
      {icon}
      {children}
    </span>
  );
}

/** Marks anything rendered from demo/sample-data.ts. */
export function SampleBadge({ className = "" }: { className?: string }) {
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border border-dashed border-lilac-400 bg-lilac-50 px-2.5 py-0.5 text-[11px] font-semibold tracking-wide text-lilac-700 uppercase ${className}`}
      title="Preview content from the sample dataset — not returned by the backend"
    >
      <FlaskConical className="size-3" aria-hidden />
      Sample data
    </span>
  );
}

const statusTone: Record<RecordingStatus, Tone> = {
  uploaded: "neutral",
  transcribing: "lilac",
  summarizing: "lilac",
  ready: "success",
  failed: "danger",
};

const dotColor: Record<RecordingStatus, string> = {
  uploaded: "bg-ink-soft",
  transcribing: "bg-lilac-500",
  summarizing: "bg-lilac-600",
  ready: "bg-emerald-500",
  failed: "bg-rose-500",
};

export function RecordingStatusBadge({ status }: { status: RecordingStatus }) {
  return (
    <Badge
      tone={statusTone[status]}
      icon={
        <span className="relative flex size-2" aria-hidden>
          {isProcessing(status) && (
            <span
              className={`absolute inline-flex size-full rounded-full opacity-60 motion-safe:animate-ping ${dotColor[status]}`}
            />
          )}
          <span className={`relative inline-flex size-2 rounded-full ${dotColor[status]}`} />
        </span>
      }
    >
      {RECORDING_STATUS_LABEL[status]}
    </Badge>
  );
}
