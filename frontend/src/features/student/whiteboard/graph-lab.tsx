"use client";

import { useDeferredValue, useState } from "react";

import { tryCompile } from "./visuals/expression";
import { CURVE_COLORS, type Range } from "./visuals/graph";
import { PlotCard } from "./visuals/plot-card";

const PRESETS = [
  { label: "Parabola", functions: ["x^2 - 4"] },
  { label: "Change a in ax²", functions: ["a x^2"] },
  { label: "Line y = mx + c", functions: ["m x + c"] },
  { label: "Two lines meet", functions: ["10 - x", "x - 4"] },
  { label: "Sine wave", functions: ["a sin(b x)"] },
];
const ZOOMS: Range[] = [[-5, 5], [-10, 10], [-20, 20]];
const MAX_FUNCTIONS = 3;

/**
 * Student graphing on the whiteboard: type up to three functions of x, use sliders for any
 * parameters (a, b, m, c, ...) and animate them to see how the graph changes. Expressions are
 * read by the safe parser in visuals/expression.ts.
 */
export function GraphLab() {
  const [inputs, setInputs] = useState<string[]>(["x^2 - 4"]);
  const [zoom, setZoom] = useState(1);
  const deferred = useDeferredValue(inputs);
  const expressions = deferred.filter((s) => s.trim() !== "").map((expression) => ({ expression }));

  const setInput = (i: number, value: string) => setInputs((prev) => prev.map((v, j) => (j === i ? value : v)));

  return (
    <div className="space-y-4 px-5 py-6 sm:px-8">
      <div className="flex flex-wrap gap-1.5" aria-label="Example graphs">
        {PRESETS.map((p) => (
          <button
            key={p.label}
            type="button"
            onClick={() => setInputs(p.functions)}
            className="rounded-full border border-border bg-surface px-3 py-1 text-xs font-medium hover:border-teal-400"
          >
            {p.label}
          </button>
        ))}
      </div>

      <div className="space-y-2">
        {inputs.map((value, i) => {
          const check = value.trim() ? tryCompile(value) : null;
          return (
            <div key={i}>
              <label className="flex items-center gap-2">
                <span className="h-0.5 w-4 shrink-0 rounded" style={{ backgroundColor: CURVE_COLORS[i] }} aria-hidden />
                <span className="font-mono text-sm text-muted">y =</span>
                <input
                  value={value}
                  onChange={(e) => setInput(i, e.target.value)}
                  aria-label={`Function ${i + 1}`}
                  placeholder="e.g. x^2 - 4 or a sin(x)"
                  spellCheck={false}
                  className="min-w-0 flex-1 rounded-lg border border-border bg-surface px-3 py-1.5 font-mono text-sm outline-none focus-visible:border-teal-500 focus-visible:ring-2 focus-visible:ring-teal-500/30"
                />
                {inputs.length > 1 && (
                  <button
                    type="button"
                    onClick={() => setInputs((prev) => prev.filter((_, j) => j !== i))}
                    aria-label={`Remove function ${i + 1}`}
                    className="grid size-7 place-items-center rounded-md text-muted hover:bg-border/50"
                  >
                    ×
                  </button>
                )}
              </label>
              {check && !check.ok && (
                <p role="status" className="ml-12 mt-1 text-xs text-amber-800 dark:text-amber-200">
                  {check.error}
                </p>
              )}
            </div>
          );
        })}
        <div className="flex flex-wrap items-center gap-2">
          {inputs.length < MAX_FUNCTIONS && (
            <button
              type="button"
              onClick={() => setInputs((prev) => [...prev, ""])}
              className="rounded-lg border border-dashed border-border px-3 py-1.5 text-xs font-medium text-muted hover:text-foreground"
            >
              + Add function
            </button>
          )}
          <span className="ml-auto flex items-center gap-1 text-xs text-muted">
            Zoom
            {ZOOMS.map((r, i) => (
              <button
                key={i}
                type="button"
                aria-pressed={zoom === i}
                onClick={() => setZoom(i)}
                className={`rounded-md px-2 py-1 font-medium ${zoom === i ? "bg-teal-700 text-white dark:bg-teal-400 dark:text-teal-950" : "hover:bg-border/50"}`}
              >
                ±{r[1]}
              </button>
            ))}
          </span>
        </div>
      </div>

      <PlotCard expressions={expressions} xRange={ZOOMS[zoom]} yRange={ZOOMS[zoom]} title="Your graph" />
      <p className="text-xs text-muted">
        Use * or a space for multiply, ^ for powers, and functions like sqrt( ), sin( ), abs( ).
        Letters other than x become sliders.
      </p>
    </div>
  );
}
