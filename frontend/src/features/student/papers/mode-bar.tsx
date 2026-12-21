"use client";

import { useEffect, useRef, useState } from "react";

import type { PaperSession } from "@/lib/api/types";

import type { SessionSettings } from "./use-paper-session";

export function formatClock(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rest = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${rest}` : `${m}:${rest}`;
}

/**
 * Seconds left on an exam, counted down from the server's `time_remaining_seconds` (so a wrong
 * device clock doesn't matter). Calls `onTimeUp` once when it reaches zero.
 */
export function useCountdown(session: PaperSession | null, onTimeUp: () => void): number | null {
  const [left, setLeft] = useState<number | null>(null);
  const fired = useRef(false);
  const callback = useRef(onTimeUp);
  useEffect(() => {
    callback.current = onTimeUp;
  }, [onTimeUp]);

  const remaining = session?.status === "in_progress" ? session.time_remaining_seconds ?? null : null;
  const id = session?.session_id;
  useEffect(() => {
    if (remaining == null) return;
    const endsAt = Date.now() + remaining * 1000;
    fired.current = false;
    const tick = () => {
      const next = Math.max(0, (endsAt - Date.now()) / 1000);
      setLeft(next);
      if (next <= 0 && !fired.current) {
        fired.current = true;
        callback.current();
      }
    };
    const timer = window.setInterval(tick, 250);
    const first = window.setTimeout(tick, 0);
    return () => {
      window.clearInterval(timer);
      window.clearTimeout(first);
    };
  }, [remaining, id]);
  return remaining == null ? null : left;
}

const pill = "rounded-full px-3 py-1 text-xs font-bold ring-1";

/** E05: which mode the attempt is in, the exam clock, hand-in, guided settings and review. */
export function ModeBar({
  session,
  secondsLeft,
  onSubmit,
  onSettings,
  onRestart,
}: {
  session: PaperSession;
  secondsLeft: number | null;
  onSubmit: () => void;
  onSettings: (settings: SessionSettings) => void;
  onRestart: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const exam = session.mode === "exam";
  // E07: the teacher chose the settings, and the assignment has a single attempt.
  const assigned = Boolean(session.assignment_id);
  const inProgress = session.status === "in_progress";
  const settings: SessionSettings = {
    hints_allowed: session.settings?.hints_allowed ?? true,
    instant_feedback: session.settings?.instant_feedback ?? true,
  };

  if (!inProgress) {
    const at = session.submitted_at
      ? new Date(session.submitted_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
      : "";
    return (
      <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-950 dark:border-sky-500/30 dark:bg-sky-500/10 dark:text-sky-100">
        <p>
          <strong>
            {session.submit_reason === "time_up" ? "Time up" : "Submitted"} at {at}
          </strong>{" "}
          · {exam ? "Exam" : "Practice"} attempt {session.attempt}. Your answers and marks are read-only. Review
          them below{exam ? " and use Check my working to see where each answer went wrong." : "."}
        </p>
        {assigned ? (
          <span className="text-xs font-semibold">Handed in to your teacher</span>
        ) : (
          <button type="button" onClick={onRestart} className="rounded-full border border-sky-400 px-3 py-1 text-xs font-semibold">
            Start a new {exam ? "exam" : "practice"} attempt
          </button>
        )}
      </div>
    );
  }

  const urgent = secondsLeft != null && secondsLeft <= 60;
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-surface px-4 py-3 text-sm">
      {exam ? (
        <>
          <span className={`${pill} bg-amber-50 text-amber-900 ring-amber-200 dark:bg-amber-500/10 dark:text-amber-100 dark:ring-amber-500/30`}>
            Timed exam · attempt {session.attempt}
          </span>
          <span
            role="timer"
            aria-label="Time left"
            className={`font-mono text-lg font-bold tabular-nums ${urgent ? "text-red-700 dark:text-red-300" : ""}`}
          >
            {secondsLeft == null ? "–:––" : formatClock(secondsLeft)}
          </span>
          <span className="text-xs text-muted">No hints or checking until you submit. Answers save as you go.</span>
        </>
      ) : (
        <>
          <span className={`${pill} bg-emerald-50 text-emerald-900 ring-emerald-200 dark:bg-emerald-500/10 dark:text-emerald-100 dark:ring-emerald-500/30`}>
            Guided practice
          </span>
          {assigned ? (
            <span className="text-xs text-muted">
              Set by your teacher · hints {settings.hints_allowed ? "on" : "off"} · checking{" "}
              {settings.instant_feedback ? "on" : "off"}
            </span>
          ) : (
          <>
          <label className="flex items-center gap-1 text-xs">
            <input
              type="checkbox"
              checked={settings.hints_allowed}
              onChange={(e) => onSettings({ ...settings, hints_allowed: e.target.checked })}
            />
            Hints
          </label>
          <label className="flex items-center gap-1 text-xs">
            <input
              type="checkbox"
              checked={settings.instant_feedback}
              onChange={(e) => onSettings({ ...settings, instant_feedback: e.target.checked })}
            />
            Check as I go
          </label>
          </>
          )}
        </>
      )}
      <span className="ml-auto flex items-center gap-2">
        {confirming ? (
          <>
            <span className="text-xs">Hand it in? You can&apos;t change it afterwards.</span>
            <button
              type="button"
              onClick={() => {
                setConfirming(false);
                onSubmit();
              }}
              className="rounded-full bg-brand-600 px-3 py-1 text-xs font-semibold text-white"
            >
              Yes, submit
            </button>
            <button type="button" onClick={() => setConfirming(false)} className="text-xs underline">
              Keep working
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={() => setConfirming(true)}
            className="rounded-full border border-brand-400 px-3 py-1 text-xs font-semibold text-brand-700 dark:text-brand-200"
          >
            {exam ? "Submit exam" : "Hand in"}
          </button>
        )}
      </span>
    </div>
  );
}
