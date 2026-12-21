import { formatBytes } from "../lib/format";
import type { UploadProgress } from "../lib/teacher-api";

/** Real upload progress (bytes sent), shared by the recording and document upload forms. */
export function UploadProgressBar({ progress }: { progress: UploadProgress }) {
  const total = progress.total || 1;
  const percent = Math.min(100, Math.round((progress.loaded / total) * 100));
  const sent = progress.loaded >= total;
  return (
    <div className="mt-4" data-testid="upload-progress">
      <div className="flex items-center justify-between text-[13px]">
        <span className="font-medium text-ink">{sent ? "Saving on the server…" : "Uploading…"}</span>
        <span className="text-ink-muted tabular-nums">
          {formatBytes(progress.loaded)} / {formatBytes(total)} · {percent}%
        </span>
      </div>
      <div
        role="progressbar"
        aria-label="Upload progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="mt-2 h-2.5 overflow-hidden rounded-full bg-white ring-1 ring-brand-100"
      >
        <div
          className={`h-full rounded-full bg-brand-600 transition-[width] duration-300 ${
            sent ? "motion-safe:animate-pulse" : ""
          }`}
          style={{ width: `${percent}%` }}
        />
      </div>
    </div>
  );
}
