"use client";

import { useEffect, useEffectEvent, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import type { TutorQuestion } from "@/lib/api/types";

import { MathExpr, MathText } from "../ui/math";
import { tryCompile } from "../whiteboard/visuals/expression";
import { FigureView } from "../whiteboard/visuals/figure";
import { CURVE_COLORS, GraphView, type PlotPoint } from "../whiteboard/visuals/graph";
import { parseVisual } from "../whiteboard/visuals/registry";
import {
  looksLikeEquation,
  numberAnswer,
  pointAnswer,
  previewLatex,
  questionText,
  readNumber,
  valuesAnswer,
  widgetFor,
} from "./answer-format";

/**
 * Answer on the board: one widget per kind of question. A widget only collects what the student
 * chose or wrote and passes it to `onSubmit` as text; the adaptive engine marks it. Nothing here
 * knows the answer.
 */
export type WidgetProps = {
  question: TutorQuestion;
  disabled: boolean;
  onSubmit: (text: string) => void;
  /** Shown in the question panel beside the board: big, easy-to-hit options. */
  large?: boolean;
};

const primary =
  "rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-40 dark:text-[#151412]";
const field =
  "rounded-lg border border-border bg-surface px-3 py-2 text-base outline-none placeholder:text-muted focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/20 disabled:opacity-60";

export function AnswerWidget(props: WidgetProps) {
  switch (widgetFor(props.question)) {
    case "true_false":
      return <TwoWay {...props} />;
    case "choice":
      return <Choices {...props} />;
    case "number":
      return <NumberAnswer {...props} />;
    case "equation":
      return <EquationAnswer {...props} />;
    case "values":
      return <ValuesAnswer {...props} />;
    case "label_diagram":
      return <DiagramAnswer {...props} />;
    case "graph_point":
      return <GraphAnswer {...props} />;
    default:
      return <ShortText {...props} />;
  }
}

/** The question itself, with its options removed (they are buttons). */
export function QuestionPrompt({ question, large = false }: { question: TutorQuestion; large?: boolean }) {
  return (
    <p className={`board-ink font-hand leading-snug ${large ? "text-[25px]" : "text-[21px]"}`} data-testid="board-question">
      <MathText text={questionText(question)} />
    </p>
  );
}

// --- Choices -----------------------------------------------------------------------------------
function TwoWay({ question, disabled, onSubmit, large = false }: WidgetProps) {
  const [sent, setSent] = useState<string | null>(null);
  return (
    <div className={`flex flex-wrap gap-3 ${large ? "[&>button]:flex-1 [&>button]:py-5 [&>button]:text-2xl" : ""}`} role="group" aria-label="Choose an answer">
      {(question.choices ?? []).map((c) => (
        <button
          key={c}
          type="button"
          disabled={disabled}
          aria-pressed={sent === c}
          onClick={() => {
            setSent(c);
            onSubmit(c);
          }}
          className={`min-w-28 rounded-xl border-2 px-6 py-3 font-hand text-xl capitalize transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50 ${
            sent === c ? "border-accent bg-accent/15" : "border-border bg-surface hover:border-accent hover:bg-accent/5"
          }`}
        >
          {c}
        </button>
      ))}
    </div>
  );
}

function Choices({ question, disabled, onSubmit, large = false }: WidgetProps) {
  const choices = question.choices ?? [];
  const [picked, setPicked] = useState<number | null>(null);
  const submit = () => picked !== null && onSubmit(choices[picked]);

  // A-F or 1-6 pick an option, wherever the focus is (unless the student is typing somewhere).
  const pickByKey = useEffectEvent((event: globalThis.KeyboardEvent) => {
    const target = event.target instanceof Element ? event.target : null;
    if (disabled || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
    if (target?.closest("input, textarea, select, [contenteditable=true], [role=dialog]")) return;
    const key = event.key.toLowerCase();
    const index = "abcdef".includes(key) && key.length === 1 ? "abcdef".indexOf(key) : Number(key) - 1;
    if (Number.isInteger(index) && index >= 0 && index < choices.length) {
      event.preventDefault();
      setPicked(index);
    }
  });
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => pickByKey(event);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="space-y-3">
      <div role="radiogroup" aria-label="Choose an answer" className={`grid ${large ? "gap-2.5" : "gap-2 sm:grid-cols-2"}`}>
        {choices.map((c, i) => (
          <button
            key={c}
            type="button"
            role="radio"
            aria-checked={picked === i}
            disabled={disabled}
            onClick={() => setPicked(i)}
            onDoubleClick={() => {
              setPicked(i);
              onSubmit(c);
            }}
            className={`flex items-start gap-3 rounded-xl border-2 text-left leading-snug transition-colors ${
              large ? "min-h-14 px-4 py-3.5 text-lg" : "px-3.5 py-2.5 text-[15px]"
            } focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60 ${
              picked === i ? "border-accent bg-accent/10" : "border-border bg-surface hover:border-accent/60"
            }`}
          >
            <span
              aria-hidden
              className={`mt-px grid shrink-0 place-items-center rounded-full font-bold ${large ? "size-7 text-sm" : "size-6 text-xs"} ${
                picked === i ? "bg-accent text-white dark:text-[#151412]" : "bg-border/70"
              }`}
            >
              {"ABCDEF"[i]}
            </span>
            <span>
              <span className="sr-only">{"ABCDEF"[i]}: </span>
              <MathText text={c} />
            </span>
          </button>
        ))}
      </div>
      <button type="button" className={`${primary} ${large ? "w-full py-3 text-base" : ""}`} disabled={disabled || picked === null} onClick={submit}>
        Check my answer
      </button>
    </div>
  );
}

// --- Typed answers -----------------------------------------------------------------------------
function Working({ show }: { show: boolean }) {
  const [open, setOpen] = useState(false);
  if (!show) return null;
  return open ? (
    <label className="block space-y-1">
      <span className="text-xs text-muted">Working space (just for you, not marked)</span>
      <textarea rows={3} className={`${field} w-full resize-y font-hand text-lg`} aria-label="Working space" />
    </label>
  ) : (
    <button type="button" onClick={() => setOpen(true)} className="text-[13px] font-medium text-muted hover:text-foreground">
      + Working space
    </button>
  );
}

function Problem({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="text-[13px] text-danger">
      {children}
    </p>
  );
}

function enter(event: KeyboardEvent, submit: () => void) {
  if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
    event.preventDefault();
    submit();
  }
}

function NumberAnswer({ question, disabled, onSubmit }: WidgetProps) {
  const [value, setValue] = useState("");
  const [tried, setTried] = useState(false);
  const variables = question.variables ?? [];
  const answer = numberAnswer(value, variables);
  const unit = question.interaction?.unit;
  const submit = () => {
    setTried(true);
    if (answer) onSubmit(answer);
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {variables.length === 1 && <MathExpr latex={`${variables[0]} =`} className="board-ink text-xl" />}
        <input
          aria-label={variables.length === 1 ? `Value of ${variables[0]}` : "Your answer"}
          inputMode="text"
          autoComplete="off"
          value={value}
          disabled={disabled}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => enter(e, submit)}
          placeholder="?"
          className={`${field} w-32 text-center font-hand text-xl`}
        />
        {unit && <span className="text-sm text-muted">{unit}</span>}
        <button type="button" className={primary} disabled={disabled || value.trim() === ""} onClick={submit}>
          Check my answer
        </button>
      </div>
      {tried && value.trim() !== "" && !answer && <Problem>Write a number, like 3, −2 or 1/2.</Problem>}
      <Working show={question.interaction?.allow_working ?? false} />
    </div>
  );
}

function ValuesAnswer({ question, disabled, onSubmit }: WidgetProps) {
  const variables = question.variables ?? [];
  const [values, setValues] = useState<Record<string, string>>({});
  const [tried, setTried] = useState(false);
  const answer = valuesAnswer(values, variables);
  const bad = variables.some((v) => (values[v] ?? "").trim() !== "" && readNumber(values[v]) === null);
  const submit = () => {
    setTried(true);
    if (answer && !bad) onSubmit(answer);
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {variables.map((v) => (
          <label key={v} className="flex items-center gap-2">
            <MathExpr latex={`${v} =`} className="board-ink text-xl" />
            <input
              aria-label={`Value of ${v}`}
              autoComplete="off"
              value={values[v] ?? ""}
              disabled={disabled}
              onChange={(e) => setValues((all) => ({ ...all, [v]: e.target.value }))}
              onKeyDown={(e) => enter(e, submit)}
              placeholder="?"
              className={`${field} w-24 text-center font-hand text-xl`}
            />
          </label>
        ))}
        <button type="button" className={primary} disabled={disabled || !answer || bad} onClick={submit}>
          Check my answer
        </button>
      </div>
      {tried && bad && <Problem>Write numbers, like 3, −2 or 1/2.</Problem>}
      <p className="text-[13px] text-muted">Only found one? Send it, you&apos;ll get feedback on that part.</p>
      <Working show={question.interaction?.allow_working ?? false} />
    </div>
  );
}

const PAD = ["x", "y", "+", "−", "=", "/", "(", ")"];

function EquationAnswer({ question, disabled, onSubmit }: WidgetProps) {
  const [value, setValue] = useState("");
  const [tried, setTried] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const ok = looksLikeEquation(value);
  const submit = () => {
    setTried(true);
    if (ok) onSubmit(value.trim());
  };
  const insert = (text: string) => {
    const el = input.current;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    setValue(value.slice(0, start) + text + value.slice(end));
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + text.length, start + text.length);
    });
  };
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={input}
          aria-label="Your equation"
          autoComplete="off"
          spellCheck={false}
          value={value}
          disabled={disabled}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => enter(e, submit)}
          placeholder={question.answer_example ?? "… = …"}
          className={`${field} min-w-0 flex-1 font-hand text-xl sm:max-w-72`}
        />
        <button type="button" className={primary} disabled={disabled || value.trim() === ""} onClick={submit}>
          Check my answer
        </button>
        {value.trim() !== "" && (
          <span className="board-ink min-w-0 overflow-x-auto text-xl" aria-hidden data-testid="equation-preview">
            <MathExpr latex={previewLatex(value)} />
          </span>
        )}
      </div>
      <div className="flex flex-wrap gap-1" aria-label="Maths keys" role="group">
        {PAD.map((k) => (
          <button
            key={k}
            type="button"
            disabled={disabled}
            onClick={() => insert(k === "−" ? "-" : k)}
            className="min-w-9 rounded-md border border-border bg-surface px-2 py-1 font-mono text-sm hover:border-accent disabled:opacity-40"
          >
            {k}
          </button>
        ))}
      </div>
      {tried && !ok && <Problem>Write one equation with an equals sign, like {question.answer_example ?? "2x = 14"}.</Problem>}
      <Working show={question.interaction?.allow_working ?? false} />
    </div>
  );
}

function ShortText({ question, disabled, onSubmit, large = false }: WidgetProps) {
  const [value, setValue] = useState("");
  const id = useId();
  const submit = () => value.trim() !== "" && onSubmit(value);
  return (
    <div className={large ? "flex flex-col gap-2.5" : "flex flex-wrap items-end gap-2"}>
      <label htmlFor={id} className="sr-only">
        Your answer
      </label>
      <textarea
        id={id}
        rows={large ? 4 : 2}
        value={value}
        disabled={disabled}
        maxLength={2000}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => enter(e, submit)}
        placeholder={question.answer_example ? `Write ${question.answer_example}…` : "Write your answer…"}
        className={`${field} min-w-0 flex-1 resize-none font-hand text-xl leading-snug ${large ? "w-full" : ""}`}
      />
      <button type="button" className={`${primary} ${large ? "py-3 text-base" : ""}`} disabled={disabled || value.trim() === ""} onClick={submit}>
        Check my answer
      </button>
    </div>
  );
}

// --- Answers on a picture ----------------------------------------------------------------------
function DiagramAnswer({ question, disabled, onSubmit }: WidgetProps) {
  const [picked, setPicked] = useState<string | null>(null);
  const spec = useMemo(() => parseVisual(question.interaction?.visual), [question]);
  const targets = question.interaction?.targets ?? [];
  if (spec?.type !== "draw_figure") return <Choices question={question} disabled={disabled} onSubmit={onSubmit} />;
  const label = (part: string) => targets.find((t) => t.part_id === part)?.value ?? null;
  return (
    <div className="grid items-center gap-3 sm:grid-cols-[minmax(0,1fr)_auto] [&_.fig_svg]:max-h-64">
      <FigureView
        spec={spec}
        animate={false}
        pick={{
          parts: targets.map((t) => t.part_id),
          picked: targets.find((t) => t.value === picked)?.part_id ?? null,
          disabled,
          onPick: (part) => setPicked(label(part)),
        }}
      />
      <div className="space-y-2">
        <div role="radiogroup" aria-label="Choose a part of the diagram" className="flex gap-2 sm:flex-col">
          {targets.map((t) => (
            <button
              key={t.value}
              type="button"
              role="radio"
              aria-checked={picked === t.value}
              aria-label={`Part ${t.value}`}
              disabled={disabled}
              onClick={() => setPicked(t.value)}
              className={`rounded-lg border-2 px-4 py-1.5 font-hand text-xl disabled:opacity-50 ${
                picked === t.value ? "border-accent bg-accent/15" : "border-border bg-surface hover:border-accent/60"
              }`}
            >
              {t.value}
            </button>
          ))}
        </div>
        <button
          type="button"
          className={primary}
          disabled={disabled || picked === null}
          onClick={() => picked && onSubmit(picked)}
        >
          Check my answer
        </button>
      </div>
    </div>
  );
}

function GraphAnswer({ question, disabled, onSubmit }: WidgetProps) {
  const spec = useMemo(() => parseVisual(question.interaction?.visual), [question]);
  const [point, setPoint] = useState<PlotPoint | null>(null);
  const functions = useMemo(
    () =>
      spec?.type === "plot_function"
        ? spec.functions.flatMap((f, i) => {
            const r = tryCompile(f.expression);
            return r.ok ? [{ expr: r.expr, color: CURVE_COLORS[i % CURVE_COLORS.length], label: f.label ?? r.expr.source }] : [];
          })
        : [],
    [spec],
  );
  if (spec?.type !== "plot_function") return <ValuesAnswer question={question} disabled={disabled} onSubmit={onSubmit} />;
  const clamp = (v: number, [lo, hi]: readonly [number, number]) => Math.min(hi, Math.max(lo, v));
  const move = (dx: number, dy: number) =>
    setPoint((p) => {
      const from = p ?? { x: 0, y: 0 };
      return { x: clamp(from.x + dx, spec.x_range), y: clamp(from.y + dy, spec.y_range) };
    });
  return (
    <div className="grid items-center gap-3 sm:grid-cols-[minmax(0,22rem)_auto]">
      <div
        role="application"
        tabIndex={0}
        aria-label="Graph. Click a point, or use the arrow keys to move it."
        className="rounded-2xl focus-visible:outline-2 focus-visible:outline-accent"
        onKeyDown={(e) => {
          if (disabled) return;
          const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
          if (step) {
            e.preventDefault();
            move(step[0], step[1]);
          } else if (e.key === "Enter" && point) {
            e.preventDefault();
            onSubmit(pointAnswer(point));
          }
        }}
      >
        <GraphView
          functions={functions}
          xRange={spec.x_range}
          yRange={spec.y_range}
          points={point ? [{ ...point, label: `(${point.x}, ${point.y})` }] : []}
          title={spec.title}
          onPick={disabled ? undefined : (x, y) => setPoint({ x: Math.round(x), y: Math.round(y) })}
        />
      </div>
      <div className="space-y-2 text-sm">
        <p aria-live="polite" className="board-ink font-hand text-xl">
          {point ? `x = ${point.x}, y = ${point.y}` : "No point chosen yet"}
        </p>
        <button
          type="button"
          className={primary}
          disabled={disabled || !point}
          onClick={() => point && onSubmit(pointAnswer(point))}
        >
          Check my answer
        </button>
      </div>
    </div>
  );
}
