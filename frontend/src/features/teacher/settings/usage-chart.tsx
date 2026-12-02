"use client";

import { useState } from "react";

import type { OpsStatus } from "@/lib/api/types";
import { axis, compact, dayLabel, tokens } from "./system-state";

type Day = OpsStatus["ai"]["days"][number];

/**
 * AI tokens per day: one series, so no legend. Each column has a hover/focus tooltip, and the same
 * numbers are in a table below.
 */
export function UsageChart({ days }: { days: Day[] }) {
  const [active, setActive] = useState<number | null>(null);
  const scale = axis(Math.max(...days.map(tokens), 0));
  const shown = active === null ? null : days[active];

  return (
    <figure>
      <figcaption className="text-sm font-medium text-ink">AI tokens per day (last 7 days, UTC)</figcaption>
      <div className="mt-4 flex gap-3">
        <div aria-hidden className="relative h-44 w-10 shrink-0 text-right text-[11px] text-ink-muted tabular-nums">
          {scale.ticks.map((tick) => (
            <span
              key={tick}
              className="absolute right-0 translate-y-1/2"
              style={{ bottom: `${(tick / scale.max) * 100}%` }}
            >
              {compact(tick)}
            </span>
          ))}
        </div>
        <div className="relative min-w-0 flex-1">
          <div className="relative h-44">
            {scale.ticks.map((tick) => (
              <span
                key={tick}
                aria-hidden
                className="absolute inset-x-0 h-px bg-line"
                style={{ bottom: `${(tick / scale.max) * 100}%` }}
              />
            ))}
            <ul className="absolute inset-0 flex" onMouseLeave={() => setActive(null)}>
              {days.map((day, i) => {
                const total = tokens(day);
                return (
                  <li key={day.date} className="relative flex-1">
                    <button
                      type="button"
                      className="absolute inset-0 flex items-end justify-center rounded-md focus-visible:outline-2 focus-visible:outline-brand-600"
                      aria-label={`${dayLabel(day.date)}: ${total.toLocaleString("en-GB")} tokens, ${day.calls} calls, ${day.failed} failed`}
                      onMouseEnter={() => setActive(i)}
                      onFocus={() => setActive(i)}
                      onBlur={() => setActive(null)}
                      onClick={() => setActive(i)}
                    >
                      <span
                        className={`block w-full max-w-6 rounded-t transition-colors ${active === i ? "bg-brand-700" : "bg-brand-600"}`}
                        style={{ height: total ? `max(2px, ${(total / scale.max) * 100}%)` : 0 }}
                      />
                    </button>
                  </li>
                );
              })}
            </ul>
            {shown && active !== null && (
              <div
                role="tooltip"
                className="pointer-events-none absolute -top-2 z-10 w-40 rounded-xl border border-line bg-white p-3 text-xs shadow-lift"
                style={active < days.length / 2 ? { left: `${((active + 1) / days.length) * 100}%` } : { right: `${((days.length - active) / days.length) * 100}%` }}
              >
                <p className="font-semibold text-ink">{dayLabel(shown.date)}</p>
                <p className="mt-1 text-ink">{tokens(shown).toLocaleString("en-GB")} tokens</p>
                <p className="text-ink-muted">
                  {shown.calls} calls, {shown.failed} failed
                </p>
                {shown.audio_seconds > 0 && (
                  <p className="text-ink-muted">{Math.round(shown.audio_seconds / 60)} min of audio</p>
                )}
              </div>
            )}
          </div>
          <div aria-hidden className="mt-2 flex text-center text-[11px] text-ink-muted">
            {days.map((day) => (
              <span key={day.date} className="flex-1 whitespace-nowrap">
                {dayLabel(day.date)}
              </span>
            ))}
          </div>
        </div>
      </div>
      <details className="mt-4 text-sm">
        <summary className="cursor-pointer text-[13px] font-medium text-brand-700">Show as a table</summary>
        <div className="mt-2 overflow-x-auto">
          <table className="w-full min-w-[28rem] text-left text-[13px] tabular-nums">
            <thead className="text-ink-muted">
              <tr>
                {["Day", "Calls", "Failed", "Held back", "Tokens in", "Tokens out"].map((h) => (
                  <th key={h} scope="col" className="py-1.5 pr-3 font-medium">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="text-ink">
              {days.map((d) => (
                <tr key={d.date} className="border-t border-line">
                  <th scope="row" className="py-1.5 pr-3 font-medium">
                    {dayLabel(d.date)}
                  </th>
                  {[d.calls, d.failed, d.held_back, d.prompt_tokens, d.completion_tokens].map((value, i) => (
                    <td key={i} className="py-1.5 pr-3">
                      {value.toLocaleString("en-GB")}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  );
}
