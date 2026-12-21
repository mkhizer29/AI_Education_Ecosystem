"use client";

import Link from "next/link";
import { useMemo, useRef, useState } from "react";

import type { Lesson } from "@/lib/api/types";
import { DEMO } from "@/lib/demo";

import { setAvatarHidden, useAvatarHidden } from "../character/characters";
import { useLessonSession } from "../lib/use-lesson-session";
import { ErrorNotice } from "../ui/states";
import { hasReadAloudChoice } from "../voice/read-aloud-preference";
import { buildTimeline } from "../whiteboard/board-model";
import { AnswerDock } from "./answer-dock";
import { notebookHref } from "../notebook/saved-lessons";
import { LessonPlanButton } from "./lesson-plan";
import { Captions, ControlBar, IconButton } from "./subtitle-bar";
import { TeachingBoard } from "./teaching-board";
import { AskBox, Transcript } from "./transcript";
import { TutorAvatar } from "./tutor-avatar";
import { TutorProgress } from "./tutor-progress";
import { TutorSetup } from "./tutor-setup";
import { useClassroom } from "./use-classroom";
import { useImmersive } from "./use-immersive";
import { useTutorPreferences } from "./use-tutor-preferences";

/**
 * One lesson in one viewport: the whiteboard with the tutor at it, subtitles over its bottom
 * centre, the controls under it, and the transcript beside it. While a question is waiting, the
 * screen splits: board and tutor on the left, the question with large options on the right; once
 * it is answered the board takes the full width again. All of these are views of ONE lesson
 * session, so a reply, a restored session or "Start over" changes them together. Full screen and
 * the split re-arrange the same elements; nothing is re-mounted.
 */
export function ClassroomView({
  lesson,
  questionId = null,
  resumeSessionId = null,
  homeHref = "/student",
  topicName = null,
  objectives = [],
}: {
  lesson: Lesson;
  /** Practice question the student asked about (P05 link); sent as LessonContext.question_id. */
  questionId?: string | null;
  /** A saved lesson to reopen (FYP-27), e.g. from "Continue learning" on another device. */
  resumeSessionId?: string | null;
  homeHref?: string;
  topicName?: string | null;
  objectives?: string[];
}) {
  const session = useLessonSession(
    DEMO.studentId,
    { topic_id: lesson.topic_id, lesson_id: lesson.lesson_id, question_id: questionId },
    resumeSessionId,
  );
  const classroom = useClassroom(session, { reviewSpoken: true });
  const hideAvatar = useAvatarHidden();
  const preferences = useTutorPreferences(session.state);
  const root = useRef<HTMLDivElement>(null);
  const immersive = useImmersive(root);
  const [setup, setSetup] = useState(false);
  const [side, setSide] = useState(true); // wide screens: beside the board
  const [sheet, setSheet] = useState(false); // small screens: over the board, on request
  const [notes, setNotes] = useState(false);
  // Asking about the board pauses the tutor; cancelling lets it carry on (FYP-25).
  const pausedForMark = useRef(false);

  const { playback, player } = classroom;
  const { held } = classroom;
  const timeline = useMemo(() => {
    const all = buildTimeline(session.messages);
    if (!held) return all;
    // A turn the student cut into keeps its unseen board items hidden until it carries on.
    const seen = new Set(held.revealed.map((id) => `${held.messageId}:${id}`));
    return all.filter((op) => op.messageId !== held.messageId || seen.has(op.key));
  }, [session.messages, held]);
  // While the tutor plays a turn, the board shows only what it has written so far. The student
  // can take over (step through the board) without stopping the voice.
  const [released, setReleased] = useState<string | null>(null);
  const beatKey = playback ? `${playback.messageId}#${playback.beat}` : null;
  const controlledUpTo = useMemo(() => {
    if (!playback || playback.revealed === null || released === beatKey) return null;
    const first = timeline.findIndex((op) => op.messageId === playback.messageId);
    if (first < 0) return null;
    const own = timeline.filter((op) => op.messageId === playback.messageId);
    const ids = new Set(playback.revealed.map((id) => `${playback.messageId}:${id}`));
    return first + own.filter((op) => ids.has(op.key)).length;
  }, [beatKey, playback, released, timeline]);

  const adaptive = session.messages.some((m) => m.tutor);
  const active = session.state.status === "active";
  const sessionId = session.state.status === "active" ? session.state.session.session_id : null;
  const started = active || session.state.status === "restoring";
  const done = classroom.turn?.phase === "completed" && !player.playing;
  // A question is waiting and the tutor has finished presenting it: split the screen.
  const asking = active && !done && classroom.question !== null && !player.playing;

  const showBoard = () => setSheet(false);
  const openSetup = () => {
    player.pause(); // keeps the place; Continue carries on
    setSetup(true);
  };
  const start = () => {
    // Pressing Start is a clear "talk to me"; a student who muted the tutor before stays muted.
    if (!hasReadAloudChoice() && classroom.narrator.supported) classroom.setAutoSpeak(true);
    void session.start({
      personality: preferences.prefs.personality,
      intensity: preferences.prefs.intensity,
      pace: preferences.prefs.pace,
      teaching_style: preferences.prefs.teaching_style ?? undefined,
      custom_instructions: preferences.prefs.custom_instructions ?? undefined,
      mild_language: preferences.prefs.mild_language,
    });
  };

  return (
    <div
      ref={root}
      data-testid="classroom"
      data-immersive={immersive.mode}
      className={`student-theme font-brand flex flex-col overflow-hidden bg-surface ${
        immersive.active
          ? "fixed inset-0 z-50 h-dvh w-screen"
          : "relative h-[calc(100dvh-6.5rem)] min-h-[26rem] rounded-xl border border-border md:h-[calc(100dvh-3rem)] lg:h-[calc(100dvh-4rem)]"
      }`}
    >
      <header className="flex shrink-0 items-center gap-x-4 gap-y-1 border-b border-border px-4 py-2 max-md:flex-wrap">
        <div className="flex min-w-0 items-baseline gap-3">
          {!immersive.active && (
            <Link href={homeHref} className="shrink-0 text-sm font-medium text-muted hover:text-foreground">
              ← <span className="max-sm:sr-only">All lessons</span>
            </Link>
          )}
          <h1 className="min-w-0 truncate text-[15px] font-semibold" title={topicName ? `${topicName}: ${lesson.title}` : lesson.title}>
            {lesson.title}
          </h1>
        </div>
        <TutorProgress messages={session.messages} presenting={player.playing} compact />
        <div className="ml-auto flex shrink-0 items-center gap-1">
          {active && session.state.status === "active" && session.state.session.tutor && (
            <LessonPlanButton
              sessionId={session.state.session.session_id}
              version={session.messages.length}
              initial={session.state.session.tutor.plan ?? null}
            />
          )}
          {sessionId && (
            <Link
              href={notebookHref(sessionId)}
              target="_blank"
              rel="noopener"
              title="Your revision notes for this lesson (opens in a new tab)"
              className={textButton}
            >
              Notes
            </Link>
          )}
          {objectives.length > 0 && !(active && session.state.status === "active" && session.state.session.tutor) && (
            <div className="relative max-md:hidden">
              <button type="button" aria-expanded={notes} onClick={() => setNotes(!notes)} className={`${textButton} max-lg:hidden`}>
                What you&apos;ll learn
              </button>
              {notes && (
                <ul className="absolute top-full right-0 z-30 mt-1 w-72 list-disc space-y-1 rounded-lg border border-border bg-surface py-3 pr-4 pl-8 text-sm text-muted shadow-lift">
                  {objectives.map((o) => (
                    <li key={o}>{o}</li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <button type="button" onClick={openSetup} className={textButton}>
            Your tutor
          </button>
          {active && (
            <button
              type="button"
              onClick={classroom.startOver}
              disabled={session.sending}
              title="Start a new conversation for this lesson"
              className={textButton}
            >
              Start over
            </button>
          )}
          {active && adaptive && (
            <IconButton label={hideAvatar ? "Show tutor character" : "Hide tutor character"} pressed={!hideAvatar}
              onClick={() => setAvatarHidden(!hideAvatar)}>
              <circle cx="12" cy="8" r="3" />
              <path d="M5 20c0-4 3-7 7-7s7 3 7 7" />
              {hideAvatar && <path d="m3 3 18 18" />}
            </IconButton>
          )}
          <span className={immersive.active || asking ? "hidden" : "max-xl:hidden"}>
            <IconButton label={side ? "Hide transcript" : "Show transcript"} pressed={side} onClick={() => setSide(!side)}>
              <path d="M4 5h16v14H4zM15 5v14" />
            </IconButton>
          </span>
          <span className={immersive.active || asking ? "" : "xl:hidden"}>
            <IconButton label={sheet ? "Back to the board" : "Transcript and questions"} pressed={sheet} onClick={() => setSheet(!sheet)}>
              <path d="M5 5h14v10H10l-5 4zM9 9h6M9 12h4" />
            </IconButton>
          </span>
          <IconButton
            label={immersive.active ? "Exit full screen" : "Full screen"}
            pressed={immersive.active}
            onClick={() => void (immersive.active ? immersive.exit() : immersive.enter())}
          >
            {immersive.active ? <path d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5" /> : <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />}
          </IconButton>
        </div>
      </header>

      <div className="relative flex min-h-0 flex-1">
        <main id="lesson-board" className="flex min-h-0 min-w-0 flex-1 flex-col" aria-label="Classroom">
          <div data-testid="lesson-stage" data-split={asking ? "question" : "board"} className="flex min-h-0 flex-1 max-md:flex-col">
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              <TeachingBoard
                lesson={lesson}
                timeline={timeline}
                studentId={DEMO.studentId}
                sessionId={sessionId}
                sessionActive={active}
                stepNewReplies={session.lastUpdate === "reply" && !adaptive}
                controlledUpTo={controlledUpTo}
                onTakeOver={() => setReleased(beatKey)}
                live={player.playing}
                presenter={
                  classroom.avatarVisible && !hideAvatar && (
                    <TutorAvatar layout="board" state={classroom.character} talking={classroom.talking} status={classroom.status} />
                  )
                }
                caption={active ? <Captions classroom={classroom} /> : null}
                onAsk={active ? (text, ref) => void classroom.askAboutBoard(text, ref) : undefined}
                onMarkStart={() => {
                  pausedForMark.current = classroom.player.playing && !classroom.player.paused;
                  if (pausedForMark.current) classroom.player.pause();
                }}
                onMarkEnd={(asked) => {
                  if (!asked && pausedForMark.current) classroom.player.resume();
                  pausedForMark.current = false;
                }}
                dock={
                  active && !asking ? (
                    done ? (
                      <PracticeNext topicId={lesson.topic_id} classroom={classroom} />
                    ) : (
                      <AnswerDock classroom={classroom} />
                    )
                  ) : null
                }
                overlay={
                  started && session.state.status !== "restoring" ? null : (
                    <StartCard
                      status={session.state.status}
                      error={session.state.status === "failed" ? session.state.error : null}
                      onStart={start}
                      onSetup={openSetup}
                    />
                  )
                }
                fill
              />
            </div>
            {asking && (
              <div className="flex min-h-0 flex-col border-border max-md:max-h-[58%] max-md:border-t md:w-[44%] md:shrink-0 md:border-l xl:w-[42%]">
                <AnswerDock classroom={classroom} layout="panel" />
              </div>
            )}
          </div>
          {active && <ControlBar classroom={classroom}>{immersive.active ? <AskBox classroom={classroom} compact /> : null}</ControlBar>}
        </main>

        <aside
          aria-label="Transcript and questions"
          className={`min-h-0 flex-col border-border bg-surface ${
            // Full screen, or a question beside the board: the transcript opens over it on request.
            immersive.active || asking
              ? sheet
                ? "absolute inset-y-0 right-0 z-30 flex w-full max-w-[23rem] border-l shadow-lift"
                : "hidden"
              : `max-xl:absolute max-xl:inset-0 max-xl:z-20 xl:w-[21rem] xl:shrink-0 xl:border-l 2xl:w-[23rem] ${
                  sheet ? "max-xl:flex" : "max-xl:hidden"
                } ${side ? "xl:flex" : "xl:hidden"}`
          }`}
        >
          <Transcript classroom={classroom} onShowBoard={showBoard} />
          {/* In full screen the ask box sits in the control bar, always in reach. */}
          {!immersive.active && <AskBox classroom={classroom} />}
        </aside>
      </div>

      {setup && (
        <TutorSetup
          narrator={classroom.narrator}
          preferences={preferences}
          onBeforePreview={player.pause}
          onClose={() => setSetup(false)}
        />
      )}
    </div>
  );
}

const textButton =
  "rounded-md px-2 py-1 text-[13px] font-medium text-muted hover:bg-border/50 hover:text-foreground focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-40";

function StartCard({
  status,
  error,
  onStart,
  onSetup,
}: {
  status: string;
  error: import("@/lib/api/client").ApiError | null;
  onStart: () => void;
  onSetup: () => void;
}) {
  if (status === "restoring") {
    return (
      <p role="status" className="text-sm text-muted">
        Reopening your lesson…
      </p>
    );
  }
  return (
    <div className="max-w-sm rounded-xl border border-border bg-surface p-5 shadow-lift">
      {error ? (
        <>
          <ErrorNotice error={error} onRetry={onStart} />
          <p className="mt-3 text-xs text-muted">
            The worked example on the board comes from the curriculum and works without the tutor.
          </p>
        </>
      ) : (
        <>
          <p className="font-display text-lg font-semibold">Ready when you are</p>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            One idea at a time: your tutor explains it on the board, works an example, then you try
            one. Ask for a hint or a different explanation whenever you like.
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={onStart}
              disabled={status === "starting"}
              className="rounded-lg bg-accent px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-60 dark:text-[#151412]"
            >
              {status === "starting" ? "Starting…" : "Start lesson"}
            </button>
            <button type="button" onClick={onSetup} className="text-sm font-medium text-accent hover:underline">
              Choose your tutor
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/** The lesson is done: exam-style practice next, or keep asking. */
function PracticeNext({ topicId, classroom }: { topicId: string; classroom: ReturnType<typeof useClassroom> }) {
  return (
    <section
      aria-label="Lesson finished"
      className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t-2 border-dashed border-brand-200 px-5 py-3 dark:border-brand-900"
    >
      <div>
        <h2 className="font-semibold">You&apos;ve finished the lesson</h2>
        <p className="text-sm text-muted">Try exam-style questions on your own, or ask your tutor what to revise.</p>
      </div>
      <div className="flex gap-2">
        <button
          type="button"
          disabled={classroom.session.sending}
          onClick={() => void classroom.submitText("What should I revise next?")}
          className="rounded-lg border border-border px-3 py-2 text-sm font-medium hover:border-accent disabled:opacity-40"
        >
          What should I revise?
        </button>
        <Link
          href={`/student/practice?topic=${topicId}`}
          className="rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 dark:text-[#151412]"
        >
          Start practice questions
        </Link>
      </div>
    </section>
  );
}
