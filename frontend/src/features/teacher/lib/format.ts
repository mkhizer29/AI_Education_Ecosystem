import type { RecordingStatus } from "@/lib/api/types";

/** 83_500 → "1:23"; 3_723_000 → "1:02:03". */
export function formatTimestamp(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

export function formatRange(startMs: number, endMs: number): string {
  return `${formatTimestamp(startMs)}–${formatTimestamp(endMs)}`;
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unit]}`;
}

const dateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  year: "numeric",
});
const dateTimeFormat = new Intl.DateTimeFormat("en-GB", {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

export function formatDate(iso: string): string {
  return dateFormat.format(new Date(iso));
}

export function formatDateTime(iso: string): string {
  return dateTimeFormat.format(new Date(iso));
}

/** "Demo Teacher (Ms. Khan)" → "Ms. Khan"; "Ali (demo student)" → "Ali". */
export function shortName(displayName: string): string {
  const inParens = displayName.match(/\(([^)]+)\)/)?.[1];
  if (inParens && !/demo|student|teacher/i.test(inParens)) return inParens;
  return displayName.replace(/\s*\([^)]*\)\s*/g, "").trim() || displayName;
}

export function initials(displayName: string): string {
  return shortName(displayName)
    .replace(/^(Mr|Mrs|Ms|Dr)\.?\s+/i, "")
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}

export const RECORDING_STATUSES: RecordingStatus[] = [
  "uploaded",
  "transcribing",
  "summarizing",
  "ready",
  "failed",
];

export const RECORDING_STATUS_LABEL: Record<RecordingStatus, string> = {
  uploaded: "Uploaded",
  transcribing: "Transcribing",
  summarizing: "Summarising",
  ready: "Ready",
  failed: "Failed",
};

export function isProcessing(status: RecordingStatus): boolean {
  return status === "transcribing" || status === "summarizing";
}
