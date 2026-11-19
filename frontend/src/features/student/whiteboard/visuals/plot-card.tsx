"use client";

import { useEffect, useEffectEvent, useMemo, useState } from "react";

import { tryCompile } from "./expression";
import { CURVE_COLORS, DEFAULT_RANGE, GraphView, type PlotFunction, type PlotPoint, type Range } from "./graph";
import { useParameterAnimation } from "./use-parameter-animation";

export type ParameterSpec = { name: string; value: number; min: number; max: number };

/** Default slider range for a parameter that wasn't given one. */
export function defaultParameter(name: string): ParameterSpec {
  return { name, value: 1, min: -5, max: 5 };
}

/**
 * An interactive graph: the plot, a slider for every parameter (a, b, k, ...), and an
 * "Animate" button per parameter that sweeps it so the student can watch the curve change.
 */
export function PlotCard({
  expressions,
  parameters = [],
  xRange = DEFAULT_RANGE,
  yRange = DEFAULT_RANGE,
  points = [],
  autoAnimate,
  title,
}: {
  expressions: readonly { expression: string; label?: string }[];
  parameters?: readonly ParameterSpec[];
  xRange?: Range;
  yRange?: Range;
  points?: readonly PlotPoint[];
  /** Parameter to start animating straight away (AI demonstrations). */
  autoAnimate?: string;
  title: string;
}) {
  const compiled = useMemo(
    () =>
      expressions.map((e, i) => {
        const r = tryCompile(e.expression);
        return r.ok
          ? { ok: true as const, fn: { expr: r.expr, color: CURVE_COLORS[i % CURVE_COLORS.length], label: e.label ?? r.expr.source } }
          : { ok: false as const, error: r.error, source: e.expression };
      }),
    [expressions],
  );
  const functions: PlotFunction[] = compiled.flatMap((c) => (c.ok ? [c.fn] : []));

  // Every parameter used by any curve gets a slider (given specs win, others get defaults).
  const specs = useMemo(() => {
    const names = new Set(functions.flatMap((f) => f.expr.parameters));
    const given = new Map(parameters.map((p) => [p.name, p]));
    return [...names].sort().map((n) => given.get(n) ?? defaultParameter(n));
  }, [functions, parameters]);

  const [values, setValues] = useState<Record<string, number>>({});
  const params = Object.fromEntries(specs.map((p) => [p.name, values[p.name] ?? p.value]));
  const animation = useParameterAnimation((name, value) => setValues((v) => ({ ...v, [name]: value })));

  // Start an AI-requested demonstration once, when the graph first appears.
  const autoSpec = autoAnimate ? specs.find((p) => p.name === autoAnimate) : undefined;
  const startAuto = useEffectEvent(() => {
    if (autoSpec) animation.start(autoSpec.name, autoSpec.min, autoSpec.max);
  });
  useEffect(() => {
    startAuto();
  }, []);

  return (
    <div className="space-y-3">
      <GraphView functions={functions} params={params} xRange={xRange} yRange={yRange} points={points} title={title} />
      {compiled.some((c) => !c.ok) && (
        <ul className="space-y-1 text-xs text-amber-800 dark:text-amber-200">
          {compiled.map((c, i) =>
            c.ok ? null : (
              <li key={i}>
                Couldn&apos;t draw “{c.source}”: {c.error}
              </li>
            ),
          )}
        </ul>
      )}
      {specs.length > 0 && (
        <div className="space-y-2.5">
          {specs.map((p) => {
            const isAnimating = animation.animating === p.name;
            return (
              <div key={p.name} className="flex flex-wrap items-center gap-3">
                <label className="flex min-w-[12rem] flex-1 items-center gap-3 text-sm">
                  <span className="w-12 shrink-0 font-mono font-semibold">
                    {p.name} = {params[p.name].toFixed(1)}
                  </span>
                  <input
                    type="range"
                    min={p.min}
                    max={p.max}
                    step={0.1}
                    value={params[p.name]}
                    aria-label={`Parameter ${p.name}`}
                    onChange={(e) => {
                      animation.stop();
                      setValues((v) => ({ ...v, [p.name]: Number(e.target.value) }));
                    }}
                    className="flex-1 accent-teal-700"
                  />
                </label>
                <button
                  type="button"
                  disabled={animation.reducedMotion}
                  title={animation.reducedMotion ? "Animation is off because your device prefers reduced motion" : undefined}
                  onClick={() => (isAnimating ? animation.stop() : animation.start(p.name, p.min, p.max))}
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                    isAnimating ? "bg-yellow-300 text-teal-950" : "border border-border hover:bg-border/40"
                  }`}
                >
                  {isAnimating ? `Stop` : `Animate ${p.name}`}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
