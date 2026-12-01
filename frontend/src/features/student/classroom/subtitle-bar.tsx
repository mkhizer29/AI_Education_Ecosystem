"use client";

import { useEffect, useRef, type ReactNode } from "react";

import { MathText } from "../ui/math";
import { beatsOf, sentencesOf } from "./turn-player";
import type { Classroom } from "./use-classroom";

/**
 * Live subtitles and playback controls, directly under the whiteboard. Driven by the same
 * playback as the voice, the board and the character: the sentence being said is emphasised.
 */
export function SubtitleBar({ classroom }: { classroom: Classroom }) {
  const { player, playback, narrator, latest, session } = classroom;
  const live = player.playing && playback !== null;
  const replay = latest?.tutor ? latest : null;

  // Between turns the last thing said stays readable (a restored lesson shows its last line).
  const said = latest ? beatsOf(latest).flatMap((b) => (b.speak ? [b.speak.text] : [])) : [];
  const lastLine = said.length > 0 ? said[said.length - 1] : (latest?.text ?? "");
  const sentences = live ? (playback?.sentences ?? []) : sentencesOf(lastLine);
  const current = live ? (playback?.sentence ?? 0) : -1;

  // A long beat scrolls itself so the sentence being said is always readable.
  const box = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const said = el.querySelector<HTMLElement>("[data-current]");
    el.scrollTo({ top: said ? said.offsetTop - el.offsetTop - 2 : 0, behavior: "smooth" });
  }, [current, playback?.beat, lastLine]);

  const note = session.sending
    ? "Reading your answer…"
    : narrator.preparing && live
      ? "Getting the voice ready…"
      : classroom.status;

  return (
    <section
      aria-label="Subtitles"
      className="flex shrink-0 items-stretch gap-x-3 border-t border-border bg-surface px-4 py-2 max-sm:flex-col sm:py-2.5"
    >
      <div className="min-w-0 flex-1">
        <p
          ref={box}
          lang={live ? playback?.language : undefined}
          dir={live && playback?.language ? "rtl" : undefined}
          data-testid="subtitles"
          aria-live="polite"
          className="relative max-h-[5.4rem] min-h-[3.4rem] overflow-y-auto text-[17px] leading-[1.6] max-sm:max-h-[3.4rem] max-sm:min-h-[1.6rem] max-sm:text-[15px] [@media(max-height:760px)]:max-h-[3.5rem]"
        >
          {sentences.map((s, i) => (
            <span
              key={i}
              data-current={i === current ? "true" : undefined}
              className={`transition-colors duration-200 ${
                live ? (i === current ? "font-medium text-foreground" : "text-muted") : "text-foreground"
              }`}
            >
              <MathText text={s} className="!whitespace-normal" />{" "}
            </span>
          ))}
        </p>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-3 text-xs text-muted">
          <span>{note}</span>
          {live && playback && (
            <span aria-hidden className="inline-flex h-1 w-24 overflow-hidden rounded bg-border">
              <span className="bg-accent" style={{ width: `${((playback.beat + 1) / playback.beats) * 100}%` }} />
            </span>
          )}
          {narrator.fellBack && <span>Natural voice unavailable, using your browser&apos;s voice.</span>}
        </p>
      </div>

      <div className="flex shrink-0 items-center gap-1 max-sm:justify-end" role="group" aria-label="Playback">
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
        <IconButton
          label={classroom.autoSpeak ? "Mute the tutor" : "Turn the tutor's voice on"}
          pressed={classroom.autoSpeak}
          disabled={!narrator.supported}
          onClick={() => classroom.setAutoSpeak(!classroom.autoSpeak)}
        >
          <path d="M4 10v4h4l5 4V6L8 10H4z" />
          {classroom.autoSpeak ? <path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a7.5 7.5 0 0 1 0 11" /> : <path d="M17 9l4 6M21 9l-4 6" />}
        </IconButton>
        <IconButton
          label={classroom.listening ? "Stop listening" : "Ask by voice"}
          pressed={classroom.listening}
          disabled={!classroom.active || !classroom.recognition.supported || session.sending}
          onClick={() => classroom.pressMic("chat")}
        >
          <rect x="9" y="3" width="6" height="11" rx="3" />
          <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
        </IconButton>
      </div>
    </section>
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
