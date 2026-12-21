"use client";

import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";

import type { ChatMessage } from "@/lib/api/types";

import { MathText } from "../ui/math";
import { ErrorNotice } from "../ui/states";
import { SpeakerIcon, VoiceStatus } from "../voice/voice-controls";
import { IconButton, MicIcon } from "./subtitle-bar";
import { beatsOf } from "./turn-player";
import { VerdictLine } from "./tutor-turn";
import type { Classroom } from "./use-classroom";

const NEAR_BOTTOM = 48;

/**
 * The whole lesson as text, in its own scroll area. Follows the tutor while the student is at the
 * bottom; reading something earlier stops it following, and "Jump to live" goes back. The same
 * messages the board and the voice use: nothing is stored twice.
 */
export function Transcript({ classroom, onShowBoard }: { classroom: Classroom; onShowBoard?: () => void }) {
  const { session, player, playback } = classroom;
  const { messages, pendingText, sending } = session;
  const scroller = useRef<HTMLDivElement>(null);
  const [following, setFollowing] = useState(true);
  const beat = player.playing ? playback?.beat : null;

  useEffect(() => {
    const el = scroller.current;
    if (el && following) el.scrollTo({ top: el.scrollHeight });
  }, [following, messages.length, beat, sending, pendingText]);

  const onScroll = () => {
    const el = scroller.current;
    if (el) setFollowing(el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_BOTTOM);
  };

  return (
    <section aria-labelledby="transcript-title" className="relative flex min-h-0 flex-1 flex-col">
      <h2 id="transcript-title" className="sr-only">
        Lesson transcript
      </h2>
      <div
        ref={scroller}
        onScroll={onScroll}
        tabIndex={0}
        role="log"
        aria-labelledby="transcript-title"
        aria-live="off"
        data-testid="transcript"
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
      >
        {messages.length === 0 && pendingText === null ? (
          <p className="py-6 text-sm text-muted">
            {classroom.active
              ? "Your session has started. Type or speak a question about this lesson."
              : "Everything the tutor says will be kept here, so you can read it again."}
          </p>
        ) : (
          <ol className="space-y-4">
            {messages.map((m) => (
              <Message key={m.message_id} message={m} classroom={classroom} onShowBoard={onShowBoard} />
            ))}
            {pendingText !== null && (
              <li className="flex justify-end">
                <div className="max-w-[90%] rounded-lg bg-[var(--background)] px-3 py-2 text-[15px] text-muted ring-1 ring-border">
                  <MathText text={pendingText} />
                </div>
              </li>
            )}
            {sending && <li className="text-xs text-muted italic">Tutor is thinking…</li>}
          </ol>
        )}
      </div>
      {!following && (
        <button
          type="button"
          onClick={() => setFollowing(true)}
          className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-full bg-accent px-3.5 py-1.5 text-xs font-semibold text-white shadow-lift hover:bg-brand-700 dark:text-[#151412]"
        >
          Jump to live ↓
        </button>
      )}
    </section>
  );
}

function Message({
  message,
  classroom,
  onShowBoard,
}: {
  message: ChatMessage;
  classroom: Classroom;
  onShowBoard?: () => void;
}) {
  const { player, playback, narrator } = classroom;
  const mine = message.role === "student";
  const playing = player.playing && playback?.messageId === message.message_id;
  if (mine) {
    return (
      <li className="flex justify-end">
        <div className="max-w-[90%] rounded-lg bg-[var(--background)] px-3 py-2 text-[15px] leading-relaxed ring-1 ring-border">
          {message.input_mode === "voice" && <span className="mb-0.5 block text-[11px] text-muted">Spoken</span>}
          <MathText text={message.text} />
        </div>
      </li>
    );
  }
  const beats = beatsOf(message, playing ? playback?.bilingual : classroom.bilingual)
    .flatMap((b, i) => (b.speak ? [{ index: i, text: b.speak.text, language: b.language }] : []));
  // While a turn plays, only what has been said so far; a turn the student cut into shows what
  // they had heard, until it carries on.
  const held = classroom.held?.messageId === message.message_id ? classroom.held : null;
  const said = playing
    ? beats.filter((b) => b.index <= (playback?.beat ?? 0))
    : held
      ? beats.filter((b) => b.index <= held.beat)
      : beats;
  const steps = message.whiteboard_actions?.length ?? 0;
  const speaking = message.tutor ? playing : narrator.speakingId === message.message_id;
  return (
    <li>
      <div className={`border-l-2 pl-3 text-[15px] leading-relaxed ${speaking ? "border-accent" : "border-border"}`}>
        {message.tutor && <VerdictLine turn={message.tutor} />}
        {beats.length > 0 ? (
          <div className="space-y-1.5">
            {said.map((b) => {
              const live = playing && b.index === playback?.beat;
              return (
                <p key={b.index} lang={b.language} dir={b.language ? "rtl" : undefined} aria-current={live ? "true" : undefined} className={live ? "rounded bg-accent/10 px-1.5 py-0.5" : ""}>
                  <button
                    type="button"
                    onClick={() => classroom.toggleMessage(message, b.index)}
                    title="Replay from here"
                    className="rounded text-left hover:bg-border/40 focus-visible:outline-2 focus-visible:outline-accent"
                  >
                    <MathText text={b.text} className="!whitespace-normal" />
                  </button>
                </p>
              );
            })}
          </div>
        ) : (
          <MathText text={message.text} />
        )}
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted">
          {(narrator.supported || Boolean(message.tutor)) && (
            <button
              type="button"
              onClick={() => classroom.toggleMessage(message)}
              aria-label={speaking ? "Stop reading this reply" : "Read this reply aloud"}
              className="inline-flex items-center gap-1 font-medium hover:text-foreground"
            >
              <SpeakerIcon off={speaking} />
              {speaking ? "Stop" : message.tutor ? "Replay" : "Listen"}
            </button>
          )}
          {steps > 0 && (
            <button type="button" onClick={onShowBoard} className="font-medium hover:text-foreground">
              {steps} step{steps === 1 ? "" : "s"} on the board
            </button>
          )}
        </div>
      </div>
    </li>
  );
}

/** Ask the tutor anything, typed or spoken. Answers to the question go on the board instead. */
export function AskBox({ classroom, compact = false }: { classroom: Classroom; compact?: boolean }) {
  const { session, recognition, narrator } = classroom;
  const { active, draft, listening } = classroom;
  const listeningHere = listening && classroom.micTarget === "chat";
  const send = () => void classroom.submitText(draft, classroom.draftMode);
  // While the microphone is open, the words appear in the box as they are heard; the student
  // reviews (and can edit) them before sending.
  const shown = listeningHere && recognition.interim ? [draft.trim(), recognition.interim].filter(Boolean).join(" ") : draft;

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    send();
  }
  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      send();
    }
  }

  const voice = listeningHere || (classroom.micTarget === "chat" && (classroom.autoSending || recognition.error)) || narrator.error;
  return (
    <form onSubmit={onSubmit} className={compact ? "space-y-1" : "shrink-0 space-y-2 border-t border-border p-3"}>
      {session.sendError && !classroom.question && <ErrorNotice error={session.sendError} compact />}
      <label htmlFor={compact ? "student-message-compact" : "student-message"} className="sr-only">
        Message the AI instructor
      </label>
      <div className={`flex gap-2 ${compact ? "items-center" : "items-end"}`}>
        <textarea
          id={compact ? "student-message-compact" : "student-message"}
          rows={compact ? 1 : 2}
          value={shown}
          onChange={(e) => classroom.setDraft(e.target.value)}
          onKeyDown={onKeyDown}
          maxLength={4000}
          readOnly={listening}
          disabled={!active}
          placeholder={
            listeningHere
              ? "Listening…"
              : active
                ? "Ask anything: why? slower? another way?"
                : "Start the lesson to ask questions"
          }
          className={`min-w-0 flex-1 resize-none rounded-lg border border-border bg-surface px-3 text-[15px] outline-none placeholder:text-muted focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/20 disabled:cursor-not-allowed disabled:opacity-60 ${
            compact ? "py-1.5" : "py-2"
          } ${listeningHere ? "border-red-400 italic" : ""}`}
        />
        {compact && (
          <IconButton
            label={listeningHere ? "Stop listening" : "Ask by voice"}
            pressed={listeningHere}
            disabled={!active || !recognition.supported || session.sending}
            onClick={() => classroom.pressMic("chat")}
          >
            <MicIcon />
          </IconButton>
        )}
        <button
          type="submit"
          disabled={!active || session.sending || listening || draft.trim() === ""}
          className="rounded-lg bg-accent px-3.5 py-2 text-sm font-semibold text-white hover:bg-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-40 dark:text-[#151412]"
        >
          Send
        </button>
      </div>
      {voice && (
        <VoiceStatus
          recognitionSupported={recognition.supported}
          recognitionStatus={listeningHere ? recognition.status : "idle"}
          interim={compact ? "" : recognition.interim}
          recognitionError={classroom.micTarget === "chat" ? recognition.error : null}
          onCancelListening={recognition.cancel}
          onDismissRecognitionError={recognition.clearError}
          autoSending={classroom.autoSending && classroom.micTarget === "chat"}
          onSendNow={classroom.sendSpokenNow}
          onCancelAutoSend={classroom.cancelAutoSend}
          speaking={false}
          onStopSpeaking={narrator.stop}
          synthesisError={narrator.error}
          onDismissSynthesisError={narrator.clearError}
        />
      )}
    </form>
  );
}
