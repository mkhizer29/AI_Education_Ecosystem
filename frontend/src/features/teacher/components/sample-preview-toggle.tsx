"use client";

import { FlaskConical } from "lucide-react";

import { useSamplePreview } from "../lib/sample-preview";

export function SamplePreviewToggle({ withLabel = true }: { withLabel?: boolean }) {
  const [enabled, setEnabled] = useSamplePreview();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={enabled}
      onClick={() => setEnabled(!enabled)}
      title="Fill features that are not built yet with clearly labelled sample data"
      className={`group inline-flex items-center gap-2.5 rounded-full border py-1.5 pr-1.5 pl-3 text-[13px] font-medium transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lilac-500 ${
        enabled
          ? "border-lilac-300 bg-lilac-100 text-lilac-700"
          : "border-lilac-100 bg-white text-ink-muted hover:border-lilac-200"
      }`}
    >
      <FlaskConical className="size-4" aria-hidden />
      {withLabel && <span>Sample preview</span>}
      <span
        aria-hidden
        className={`relative inline-flex h-5 w-9 items-center rounded-full transition ${
          enabled ? "bg-lilac-600" : "bg-lilac-200"
        }`}
      >
        <span
          className={`inline-block size-4 rounded-full bg-white shadow transition-transform ${
            enabled ? "translate-x-[18px]" : "translate-x-0.5"
          }`}
        />
      </span>
      <span className="sr-only">{enabled ? "on" : "off"}</span>
    </button>
  );
}
