"use client";

import { type ReactNode } from "react";

import { MathText } from "../ui/math";
import type { Classroom } from "./use-classroom";

/**
 * Subtitles over the bottom-centre of the whiteboard, like a film: only what is being said right
 * now, one or two lines on a plain semi-transparent white strip with dark text. The strip has a
 * fixed height, so nothing on the page moves as the cues change, and it looks the same in full
 * screen. Driven by the same playback as the voice, the board and the character, cue by cue
 * (`captionsOf`). The full transcript stays in its own panel.
 */
export function Captions({ classroom }: { classroom: Classroom }) {
  const { player, playback } = classroom;
  const live = player.playing && playback !== null;
  // Only while the tutor is talking: between turns the strip would cover the board, and
  // everything said is in the transcript.
  const cue = live ? (playback?.sentences[playback.sentence] ?? "") : "";
  const rtl = live && playback?.language ? "rtl" : undefined;

  return (
    <div
      data-testid="subtitles"
      aria-live="polite"
      lang={live ? playback?.language : undefined}
      dir={rtl}
      className={`pointer-events-none flex h-[3.6rem] w-full max-w-[46rem] items-center justify-center rounded-md bg-white/85 px-4 text-center text-[17px] leading-[1.45] font-medium text-[#1c1b19] shadow-sm sm:h-[3.9rem] sm:text-[18px] ${
        cue ? "" : "invisible"
      }`}
    >
      {/* Maths keeps the subtitle's dark ink (the board's light maths colour is unreadable here). */}
      <span className="line-clamp-2 [&_.katex]:!text-[#1c1b19] [&_.katex_*]:!text-[#1c1b19]">
        <MathText text={cue} className="!whitespace-normal" />
      </span>
    </div>
  );
}

/**
 * The lesson's controls, under the board (and the question): what the tutor is doing, playback
 * (say again, wait / continue, next, skip), the voice on or off, the microphone, and in full
 * screen the ask box itself, so nothing needs the side panel.
 */
export function ControlBar({ classroom, children }: { classroom: Classroom; children?: ReactNode }) {
  const { player, playback, narrator, latest, session } = classroom;
  const live = player.playing && playback !== null;
  const replay = latest?.tutor ? latest : null;
  const note = session.sending
    ? "Reading your answer…"
    : narrator.preparing && live
      ? "Getting the voice ready…"
      : classroom.status;

  return (
    <section
      aria-label="Lesson controls"
      className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-border bg-surface px-3 py-1.5 sm:px-4"
    >
      <p className="flex min-w-0 items-center gap-x-3 text-xs text-muted max-sm:order-last max-sm:w-full">
        <span className="truncate">{note}</span>
        {live && playback && (
          <span aria-hidden className="inline-flex h-1 w-20 shrink-0 overflow-hidden rounded bg-border">
            <span className="bg-accent" style={{ width: `${((playback.beat + 1) / playback.beats) * 100}%` }} />
          </span>
        )}
        {classroom.handsFree && (
          <span className="inline-flex items-center gap-1.5 text-red-700 dark:text-red-300">
            <span aria-hidden className="size-1.5 rounded-full bg-red-500 motion-safe:animate-pulse" />
            Listening: just talk to cut in
          </span>
        )}
        {classroom.latency !== null && (
          <span title="From your words to the tutor's first word" data-testid="reply-latency">
            Replied in {(classroom.latency / 1000).toFixed(1)} s
          </span>
        )}
        {classroom.voiceNotice && (
          <span role="alert" className="text-amber-800 dark:text-amber-200">
            {classroom.voiceNotice}{" "}
            <button type="button" onClick={classroom.dismissVoiceNotice} className="font-medium underline">
              OK
            </button>
          </span>
        )}
        {narrator.failing && (
          <span className="truncate">The natural voice isn&apos;t responding: lines are shown as text. Choose Smooth voice in Your tutor → Voice.</span>
        )}
      </p>
      {children && <div className="min-w-0 flex-1 basis-64">{children}</div>}
      <div className="ml-auto flex shrink-0 items-center gap-1" role="group" aria-label="Playback">
        {live ? (
          <>
            <IconButton label="Say that again" onClick={player.previousBeat}>
              <path d="M5 12a7 7 0 1 0 2.5-5.4M5 4v4h4" />
            </IconButton>
            {player.paused ? (
              <IconButton label="Continue" onClick={player.resume} strong>
                <path d="M8 5l11 7-11 7z" />
              </IconButton>
            ) : (
              <IconButton label="Wait" onClick={player.pause} strong>
                <path d="M9 6v12M15 6v12" />
              </IconButton>
            )}
            <IconButton label="Next part" onClick={player.nextBeat}>
              <path d="M6 6l8 6-8 6zM17 6v12" />
            </IconButton>
            <button
              type="button"
              onClick={player.skip}
              className="rounded-md px-2 py-1 text-xs font-medium text-muted hover:bg-border/50 hover:text-foreground"
            >
              Skip to the end
            </button>
          </>
        ) : (
          replay && (
            <IconButton label="Replay the explanation" onClick={() => player.play(replay)}>
              <path d="M5 12a7 7 0 1 0 2.5-5.4M5 4v4h4" />
            </IconButton>
          )
        )}
        <button
          type="button"
          aria-pressed={classroom.handsFree}
          disabled={!classroom.active || !classroom.recognition.supported}
          title={
            classroom.recognition.supported
              ? "Keep the microphone on: talk any time, even while the tutor is speaking, to cut in"
              : "Voice input isn't supported in this browser"
          }
          onClick={() => classroom.setHandsFree(!classroom.handsFree)}
          className={`rounded-md px-2 py-1 text-xs font-medium disabled:opacity-40 ${
            classroom.handsFree ? "bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300" : "text-muted hover:bg-border/50 hover:text-foreground"
          }`}
        >
          Hands-free
        </button>
        <IconButton
          label={classroom.autoSpeak ? "Mute the tutor" : "Turn the tutor's voice on"}
          pressed={classroom.autoSpeak}
          disabled={!narrator.supported}
          onClick={() => classroom.setAutoSpeak(!classroom.autoSpeak)}
        >
          <path d="M4 10v4h4l5 4V6L8 10H4z" />
          {classroom.autoSpeak ? <path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11" /> : <path d="M17 9l4 6M21 9l-4 6" />}
        </IconButton>
        {!children && (
          <IconButton
            label={classroom.listening ? "Stop listening" : "Ask by voice"}
            pressed={classroom.listening}
            disabled={!classroom.active || !classroom.recognition.supported || session.sending}
            onClick={() => classroom.pressMic("chat")}
          >
            <MicIcon />
          </IconButton>
        )}
      </div>
    </section>
  );
}

export function MicIcon() {
  return (
    <>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
    </>
  );
}

export function IconButton({
  label,
  onClick,
  children,
  strong = false,
  pressed,
  disabled = false,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
  strong?: boolean;
  pressed?: boolean;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={pressed}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className={`grid size-9 shrink-0 place-items-center rounded-lg transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-40 ${
        strong
          ? "bg-accent text-white hover:bg-brand-700 dark:text-[#151412]"
          : "text-muted hover:bg-border/50 hover:text-foreground"
      }`}
    >
      <svg viewBox="0 0 24 24" className="size-[18px]" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        {children}
      </svg>
    </button>
  );
}
