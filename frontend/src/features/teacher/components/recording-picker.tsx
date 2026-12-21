"use client";

import type { Recording } from "@/lib/api/types";
import { RECORDING_STATUS_LABEL } from "../lib/format";
import { selectClass } from "./field";

export function RecordingPicker({
  recordings,
  value,
  onChange,
  id,
}: {
  recordings: Recording[];
  value: string;
  onChange: (recordingId: string) => void;
  id: string;
}) {
  return (
    <div className="w-full sm:w-80">
      <label htmlFor={id} className="sr-only">
        Choose a recording
      </label>
      <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={selectClass}>
        {recordings.map((r) => (
          <option key={r.recording_id} value={r.recording_id}>
            {r.title} — {RECORDING_STATUS_LABEL[r.status]}
          </option>
        ))}
      </select>
    </div>
  );
}
