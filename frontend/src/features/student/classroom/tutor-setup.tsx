"use client";

import Image from "next/image";
import { useEffect, useEffectEvent, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import type { CharacterState } from "../character/character-state";
import { CHARACTERS, selectCharacter, setAvatarHidden, useAvatarHidden, useCharacter, type Character } from "../character/characters";
import { SvgTutor } from "../character/svg-tutor";
import { assignVoices, getSpeechSynthesis } from "../voice/speech-synthesis";
import type { Narrator, VoiceDiagnostic } from "../voice/use-narrator";
import { MAX_RATE, MIN_RATE, updateVoiceSettings, useVoiceSettings } from "../voice/voice-settings";
import { CharacterView } from "./tutor-avatar";
import { PERSONALITIES, useTutorCatalog, type Personality, type TutorPreferencesApi } from "./use-tutor-preferences";

/**
 * Meet and set up your tutor: who they are (character), how they talk (personality), how they
 * sound (voice) and how they teach. Four independent choices: any character can have any
 * personality and any voice. Previews play through the lesson's own narrator.
 */

const TABS = [
  ["character", "Character"],
  ["personality", "Personality"],
  ["voice", "Voice"],
  ["teaching", "Teaching"],
] as const;
type Tab = (typeof TABS)[number][0];

export function TutorSetup({
  narrator,
  preferences,
  onBeforePreview,
  onClose,
  initialTab = "character",
}: {
  narrator: Narrator;
  preferences: TutorPreferencesApi;
  /** Pause the lesson before anything is previewed. */
  onBeforePreview: () => void;
  onClose: () => void;
  initialTab?: Tab;
}) {
  const [tab, setTab] = useState<Tab>(initialTab);
  const panel = useRef<HTMLDivElement>(null);
  const { stop } = narrator;
  const onStop = useEffectEvent(() => stop());

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    return () => {
      onStop();
      before?.focus?.();
    };
  }, []);

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === "Escape") {
      event.preventDefault(); // closes this, not the full-screen classroom behind it
      event.stopPropagation();
      onClose();
    }
    if (event.key === "Tab") keepInside(event, panel.current);
  }

  return (
    <div className="absolute inset-0 z-40 grid place-items-center bg-black/35 p-3" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label="Your tutor"
        tabIndex={-1}
        onKeyDown={onKeyDown}
        className="flex max-h-full w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-lift outline-none"
      >
        <header className="flex shrink-0 flex-wrap items-center gap-x-6 gap-y-2 border-b border-border px-5 py-3">
          <h2 className="text-base font-semibold">Your tutor</h2>
          <div role="tablist" aria-label="Tutor settings" className="flex gap-4">
            {TABS.map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                onClick={() => {
                  narrator.stop();
                  setTab(id);
                }}
                className={`border-b-2 pb-0.5 text-sm ${
                  tab === id ? "border-accent font-semibold" : "border-transparent text-muted hover:text-foreground"
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <button type="button" onClick={onClose} className="ml-auto rounded-md px-2.5 py-1 text-sm font-medium hover:bg-border/50">
            Done
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto p-5">
          {tab === "character" && <CharacterTab narrator={narrator} personality={preferences.prefs.personality} onBeforePreview={onBeforePreview} />}
          {tab === "personality" && <PersonalityTab narrator={narrator} preferences={preferences} onBeforePreview={onBeforePreview} />}
          {tab === "voice" && <VoiceTab narrator={narrator} personality={preferences.prefs.personality} onBeforePreview={onBeforePreview} />}
          {tab === "teaching" && <TeachingTab preferences={preferences} />}
        </div>
        {preferences.error && (
          <p role="alert" className="shrink-0 border-t border-border px-5 py-2 text-sm text-danger">
            {preferences.error}
          </p>
        )}
      </div>
    </div>
  );
}

function keepInside(event: KeyboardEvent, root: HTMLElement | null) {
  const items = root?.querySelectorAll<HTMLElement>(
    "button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex='0']",
  );
  if (!items || items.length === 0) return;
  const first = items[0];
  const last = items[items.length - 1];
  if (event.shiftKey && (document.activeElement === first || document.activeElement === root)) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

// --- Character ---------------------------------------------------------------------------------
const MOVES: [CharacterState, string][] = [
  ["happy", "Celebrate"],
  ["speaking", "Explain"],
  ["writing", "Write"],
  ["pointing", "Point"],
  ["thinking", "Think"],
  ["listening", "Listen"],
  ["encouraging", "Encourage"],
  ["confused", "Puzzled"],
];
/** What the 3D rigs can show (the others look the same as listening). */
const RIG_MOVES: CharacterState[] = ["happy", "speaking", "writing", "pointing", "listening"];

const HELLO = (name: string) => `Hi, I'm ${name}. I'll be at the whiteboard, and we'll work things out together.`;

function CharacterTab({
  narrator,
  personality,
  onBeforePreview,
}: {
  narrator: Narrator;
  personality: string;
  onBeforePreview: () => void;
}) {
  const chosen = useCharacter();
  const hidden = useAvatarHidden();
  const [shown, setShown] = useState<Character>(chosen);
  const [move, setMove] = useState<CharacterState>("happy");
  const [talking, setTalking] = useState(false);
  const moves = shown.kind === "3d" ? MOVES.filter(([m]) => RIG_MOVES.includes(m)) : MOVES;

  const hear = () => {
    if (talking) {
      narrator.stop();
      setTalking(false);
      return;
    }
    onBeforePreview();
    setMove("speaking");
    const ok = narrator.speak(
      "character-preview",
      { text: HELLO(shown.name), personality, tone: "encouraging" },
      {
        onStart: () => setTalking(true),
        onDone: () => {
          setTalking(false);
          setMove("listening");
        },
      },
    );
    if (!ok) setTalking(false);
  };

  return (
    <div className="grid gap-6 md:grid-cols-[17rem_1fr]">
      <div className="space-y-3">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={!hidden} onChange={(e) => setAvatarHidden(!e.target.checked)} />
          Show character on the board
        </label>
        <div className="grid h-64 place-items-center rounded-xl bg-[var(--background)]" data-testid="character-preview" data-state={move}>
          <CharacterView character={shown} state={move} talking={talking} size={170} />
        </div>
        <div>
          <p className="text-lg font-semibold">{shown.name}</p>
          <p className="text-sm text-muted">{shown.intro}</p>
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={`Preview ${shown.name}'s animations`}>
          {moves.map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={move === id}
              onClick={() => setMove(id)}
              className={`rounded-md border px-2 py-0.5 text-[13px] ${
                move === id ? "border-accent bg-accent/10 font-medium" : "border-border text-muted hover:text-foreground"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <button type="button" onClick={hear} disabled={!narrator.supported} className="rounded-lg border border-border px-3 py-1.5 text-sm font-medium hover:border-accent disabled:opacity-40">
          {talking ? "Stop" : narrator.preparing ? "Getting the voice ready…" : `Hear ${shown.name}`}
        </button>
      </div>

      <div>
        <div role="radiogroup" aria-label="Choose your character" className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {CHARACTERS.map((c) => {
            const selected = chosen.id === c.id;
            return (
              <button
                key={c.id}
                type="button"
                role="radio"
                aria-checked={selected}
                aria-label={`${c.name}: ${c.intro}`}
                onMouseEnter={() => setShown(c)}
                onFocus={() => setShown(c)}
                onClick={() => {
                  setShown(c);
                  selectCharacter(c.id);
                }}
                className={`relative flex flex-col items-center gap-1 rounded-xl border-2 px-3 pt-3 pb-2.5 text-center transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                  selected ? "border-accent bg-accent/8" : "border-border hover:border-accent/60"
                }`}
              >
                {selected && (
                  <span className="absolute top-2 right-2 rounded-full bg-accent px-2 py-0.5 text-[11px] font-semibold text-white dark:text-[#151412]">
                    Your tutor
                  </span>
                )}
                <span className="grid h-28 place-items-center" aria-hidden>
                  {c.kind === "svg" ? (
                    <SvgTutor state={selected ? "happy" : "idle"} talking={false} palette={c.palette} size={86} />
                  ) : (
                    <Image src={c.poster} alt="" width={112} height={112} unoptimized className="h-28 w-28 object-contain" />
                  )}
                </span>
                <span className="font-semibold">{c.name}</span>
                <span className="text-xs leading-snug text-muted">{c.intro}</span>
              </button>
            );
          })}
        </div>
        <p className="mt-3 text-[13px] text-muted">
          This only changes who you see. Any character can have any personality and any voice.
        </p>
      </div>
    </div>
  );
}

// --- Personality -------------------------------------------------------------------------------
const SAMPLE_LINES: Record<Personality, string> = {
  supportive_friend: "Hey, that's so close! You've got the hard part. Let's fix one tiny sign together.",
  playful_savage: "That minus sign just packed its bags and disappeared. Bold. Let's bring it back.",
  juicy_gossip: "Girl, you need to hear this. So there's this queen called the nucleus. She holds all the DNA and runs the whole cell. But here's the tea: she does not make the energy.",
  professional_teacher: "Observe that the two terms are opposites. It follows that they cancel when the equations are added.",
  exam_focused: "Write the addition line. Name the step. That wording is what examiners look for.",
};
const SAMPLE_TONE: Record<Personality, string> = {
  supportive_friend: "encouraging",
  playful_savage: "playful",
  juicy_gossip: "playful",
  professional_teacher: "neutral",
  exam_focused: "serious",
};

function PersonalityTab({
  narrator,
  preferences,
  onBeforePreview,
}: {
  narrator: Narrator;
  preferences: TutorPreferencesApi;
  onBeforePreview: () => void;
}) {
  const catalog = useTutorCatalog(true);
  const { prefs, update } = preferences;
  const [playing, setPlaying] = useState<string | null>(null);
  const [wishes, setWishes] = useState(prefs.custom_instructions ?? "");

  const hear = (id: Personality, text: string) => {
    if (playing === id) {
      narrator.stop();
      setPlaying(null);
      return;
    }
    onBeforePreview();
    setPlaying(id);
    const ok = narrator.speak(`personality-${id}`, { text, personality: id, tone: SAMPLE_TONE[id] }, { onDone: () => setPlaying(null) });
    if (!ok) setPlaying(null);
  };

  return (
    <div className="space-y-5">
      <div role="radiogroup" aria-label="Choose a personality" className="grid gap-3 sm:grid-cols-2">
        {PERSONALITIES.map(([id, label]) => {
          const profile = catalog?.personalities.find((p) => p.personality_id === id);
          const selected = prefs.personality === id;
          return (
            <div key={id} className={`rounded-xl border-2 p-4 ${selected ? "border-accent bg-accent/8" : "border-border"}`}>
              <button
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() =>
                  void update({ personality: id, intensity: id === "playful_savage" || id === "juicy_gossip" ? 3 : 2 })
                }
                className="w-full text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="font-semibold">{profile?.name ?? label}</span>
                  {selected && <span className="text-xs font-semibold text-accent">Selected</span>}
                </span>
                <span className="mt-0.5 block text-sm text-muted">{profile?.description ?? ""}</span>
                <span className="mt-2 block border-l-2 border-border pl-2.5 text-sm italic">{SAMPLE_LINES[id]}</span>
              </button>
              <button
                type="button"
                disabled={!narrator.supported}
                onClick={() => hear(id, SAMPLE_LINES[id])}
                className="mt-2 text-[13px] font-medium text-accent hover:underline disabled:opacity-40"
              >
                {playing === id ? "Stop" : "Hear it"}
              </button>
            </div>
          );
        })}
      </div>

      <fieldset>
        <legend className="text-sm font-medium">How strong should it be?</legend>
        <div className="mt-1.5 flex gap-2" role="radiogroup" aria-label="Personality strength">
          {[
            [1, "A hint of it"],
            [2, "Clearly"],
            [3, "All the way"],
          ].map(([level, label]) => (
            <Chip key={level} selected={prefs.intensity === level} onClick={() => void update({ intensity: level as number })}>
              {label}
            </Chip>
          ))}
        </div>
      </fieldset>

      <div className="rounded-lg border border-border px-3 py-2.5">
        <label className="flex items-start gap-2.5 text-sm">
          <input
            type="checkbox"
            checked={prefs.mild_language}
            onChange={(e) => void update({ mild_language: e.target.checked })}
            className="mt-0.5 size-4 accent-accent"
          />
          <span>
            <span className="font-medium">
              Allow mild language <span className="ml-1 rounded bg-[#b42318] px-1.5 py-px text-[11px] font-bold text-white">18+</span>
            </span>
            <span className="mt-0.5 block text-xs text-muted">
              Off by default (school-safe). When on, the playful personalities may say an occasional &quot;damn&quot; or
              &quot;hell&quot; about the situation or the mistake, never about you. Only turn this on if you are 18 or older.
            </span>
          </span>
        </label>
      </div>

      <div>
        <label htmlFor="tutor-wishes" className="text-sm font-medium">
          Anything your tutor should know? (optional)
        </label>
        <textarea
          id="tutor-wishes"
          rows={2}
          maxLength={500}
          value={wishes}
          onChange={(e) => setWishes(e.target.value)}
          onBlur={() => wishes.trim() !== (prefs.custom_instructions ?? "") && void update({ custom_instructions: wishes.trim() || null })}
          placeholder="For example: use cricket examples, I get nervous with fractions"
          className="mt-1 w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm outline-none focus-visible:border-accent"
        />
        {preferences.adjusted && (
          <p role="status" className="text-xs text-muted">
            Part of this was left out: the tutor always stays kind, and never gives answers away.
          </p>
        )}
      </div>
    </div>
  );
}

function Chip({ selected, onClick, children }: { selected: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onClick}
      className={`rounded-lg border-2 px-3 py-1.5 text-sm ${
        selected ? "border-accent bg-accent/10 font-medium" : "border-border text-muted hover:text-foreground"
      }`}
    >
      {children}
    </button>
  );
}

// --- Voice -------------------------------------------------------------------------------------
/** What is really producing the sound, e.g. "Voice: Nicole · Provider: Kokoro · Status: Active". */
function VoiceLine({ diagnostic }: { diagnostic: VoiceDiagnostic }) {
  return (
    <p role="status" data-testid="voice-diagnostic" className="rounded-md bg-border/40 px-2.5 py-1.5 text-[13px]">
      <span className="font-medium">Voice:</span> {diagnostic.voice} · <span className="font-medium">Provider:</span>{" "}
      {diagnostic.provider} · <span className="font-medium">Status:</span> {diagnostic.status}
      {diagnostic.reason && (
        <>
          {" "}
          · <span className="font-medium">Reason:</span> {diagnostic.reason}
        </>
      )}
    </p>
  );
}

const TONE_SAMPLES: Record<string, [string, string, string][]> = {
  default: [
    ["neutral", "Explaining", "Let's draw an animal cell. This is the nucleus."],
    ["curious", "Asking", "A cell needs more energy for movement. Which part helps, and why?"],
    ["encouraging", "After a mistake", "You're right that it controls the cell. But look again at where energy is released."],
    ["celebrating", "Celebrating", "Yes! That's exactly it."],
  ],
  juicy_gossip: [
    ["playful", "Explaining", "Girl, so the nucleus? She's the boss. But here's the tea. She does not supply the energy!"],
    ["curious", "Asking", "So now I need your theory. Who's really powering this place?"],
    ["curious", "After a mistake", "Oh no, honey, somebody has been feeding you rumours. Here's what really happened."],
    ["celebrating", "Celebrating", "Stop. You got it? Iconic. Absolutely iconic!"],
  ],
  playful_savage: [
    ["playful", "Explaining", "Ladies and gentlemen, the nucleus. Try to contain yourselves."],
    ["playful", "Asking", "Alright, big talk. Now prove it."],
    ["playful", "After a mistake", "That answer walked in like it owned the place. Let's show it the door."],
    ["celebrating", "Celebrating", "Wait. That's actually right. Who are you?"],
  ],
};

function VoiceTab({
  narrator,
  personality,
  onBeforePreview,
}: {
  narrator: Narrator;
  personality: string;
  onBeforePreview: () => void;
}) {
  const settings = useVoiceSettings();
  const { catalog } = narrator;
  // What is really speaking (the lesson's voice is fixed once it starts), not just what is wanted.
  const natural = narrator.mode === "natural";
  const samples = TONE_SAMPLES[personality] ?? TONE_SAMPLES.default;
  const [playing, setPlaying] = useState<number | null>(null);
  const [browserVoices, setBrowserVoices] = useState<SpeechSynthesisVoice[]>([]);

  useEffect(() => {
    const s = getSpeechSynthesis();
    if (!s) return;
    const load = () => setBrowserVoices(s.synth.getVoices().filter((v) => v.lang.toLowerCase().startsWith("en")));
    const id = window.setTimeout(load, 0);
    s.synth.addEventListener?.("voiceschanged", load);
    return () => {
      window.clearTimeout(id);
      s.synth.removeEventListener?.("voiceschanged", load);
    };
  }, []);

  const own = catalog?.defaults?.find((d) => d.personality === personality);
  const ownName = catalog?.voices?.find((v) => v.voice_id === own?.voice_id)?.name;
  const ownBrowser = browserVoices.length > 0 ? assignVoices(browserVoices)[personality]?.name : undefined;

  const hear = (index: number) => {
    if (playing === index) {
      narrator.stop();
      setPlaying(null);
      return;
    }
    onBeforePreview();
    const [tone, , text] = samples[index];
    setPlaying(index);
    const ok = narrator.speak(`voice-${index}`, { text, personality, tone }, { onDone: () => setPlaying(null) });
    if (!ok) setPlaying(null);
  };
  const change = (next: Parameters<typeof updateVoiceSettings>[0]) => {
    narrator.stop();
    setPlaying(null);
    updateVoiceSettings(next);
  };

  return (
    <div className="grid gap-6 md:grid-cols-2">
      <div className="space-y-4">
        <label className="block space-y-1 text-sm">
          <span>Explanation language</span>
          <select className="block w-full rounded border border-border bg-surface p-2"
            value={settings.bilingual ? "en-ur" : "en"} onChange={(e) => change({ bilingual: e.target.value === "en-ur" })}>
            <option value="en">English</option>
            <option value="en-ur">English + اردو</option>
          </select>
        </label>
        <p className="text-xs text-muted">
          Bilingual lessons add an Urdu explanation before the question. Urdu audio uses an installed Urdu voice.
          Without one, read the Urdu subtitles. Other topics continue in English. Changes apply on replay or the next turn.
        </p>
        <div className="space-y-1.5" role="radiogroup" aria-label="Voice type">
          <p className="text-sm font-medium">Voice</p>
          <div className="flex gap-2">
            <Chip selected={settings.engine === "auto"} onClick={() => change({ engine: "auto" })}>
              Natural
            </Chip>
            <Chip selected={settings.engine === "browser"} onClick={() => change({ engine: "browser" })}>
              Smooth
            </Chip>
            {narrator.catalog?.expressive && (
              <Chip selected={settings.engine === "expressive"} onClick={() => change({ engine: "expressive" })}>
                Expressive
              </Chip>
            )}
          </div>
          <p className="text-[13px] text-muted">
            Natural: a lifelike voice made on this computer (Kokoro); it needs a moment per line. Smooth: your
            browser&apos;s own voice, instant and light.
            {narrator.catalog?.expressive &&
              " Expressive: an acted cloud voice that whispers, gasps and laughs with the personality; it uses a free daily allowance."}{" "}
            The voice stays the same for the whole lesson unless you change it here.
          </p>
          <VoiceLine diagnostic={narrator.diagnose(personality)} />
        </div>

        {natural ? (
          <label className="block space-y-1">
            <span className="text-sm font-medium">Who speaks</span>
            <select
              aria-label="Natural voice"
              className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm"
              value={settings.voiceId ?? ""}
              onChange={(e) => change({ voiceId: e.target.value || null })}
            >
              <option value="">This personality&apos;s own voice{ownName ? ` (${ownName})` : ""}</option>
              {catalog?.voices?.map((v) => (
                <option key={v.voice_id} value={v.voice_id}>
                  {v.name} · {v.description}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <label className="block space-y-1">
            <span className="text-sm font-medium">Who speaks</span>
            <select
              aria-label="Browser voice"
              className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm"
              value={settings.browserVoice ?? ""}
              onChange={(e) => change({ browserVoice: e.target.value || null })}
            >
              <option value="">This personality&apos;s own voice{ownBrowser ? ` (${ownBrowser})` : ""}</option>
              {browserVoices.map((v) => (
                <option key={v.voiceURI} value={v.voiceURI}>
                  {v.name} · {v.lang}
                </option>
              ))}
            </select>
          </label>
        )}

        <label className="block space-y-1">
          <span className="flex justify-between text-sm">
            <span className="font-medium">Speed</span>
            <span className="text-muted">{Math.round(settings.rate * 100)}%</span>
          </span>
          <input
            type="range"
            aria-label="Speaking speed"
            min={MIN_RATE}
            max={MAX_RATE}
            step={0.05}
            value={settings.rate}
            onChange={(e) => change({ rate: Number(e.target.value) })}
            className="w-full accent-[var(--accent)]"
          />
        </label>
        <p className="text-[13px] text-muted">Urdu and mixed English–Urdu speech aren&apos;t available yet.</p>
      </div>

      <div>
        <p className="text-sm font-medium">Hear it as it sounds in the lesson</p>
        <ol className="mt-2 space-y-2">
          {samples.map(([, label, text], i) => (
            <li key={label}>
              <button
                type="button"
                disabled={!narrator.supported}
                aria-pressed={playing === i}
                onClick={() => hear(i)}
                className={`w-full rounded-lg border px-3 py-2 text-left text-sm disabled:opacity-40 ${
                  playing === i ? "border-accent bg-accent/10" : "border-border hover:border-accent"
                }`}
              >
                <span className="font-semibold">
                  {label}
                  {playing === i && <span className="ml-2 font-normal text-muted">{narrator.preparing ? "getting ready…" : "playing, press to stop"}</span>}
                </span>
                <span className="block text-muted">{text}</span>
              </button>
            </li>
          ))}
        </ol>
        {narrator.error && (
          <p role="status" className="mt-2 text-[13px] text-danger">
            This voice couldn&apos;t play. Choose another one or try again.
          </p>
        )}
      </div>
    </div>
  );
}

// --- Teaching ----------------------------------------------------------------------------------
const PACES = [
  ["auto", "Normal (adaptive)"],
  ["slower", "Slower · detailed"],
  ["faster", "Faster · concise"],
] as const;

function TeachingTab({ preferences }: { preferences: TutorPreferencesApi }) {
  const catalog = useTutorCatalog(true);
  const { prefs, update } = preferences;
  return (
    <div className="space-y-6">
      <fieldset>
        <legend className="text-sm font-medium">Pace</legend>
        <div className="mt-1.5 flex flex-wrap gap-2" role="radiogroup" aria-label="Teaching pace">
          {PACES.map(([id, label]) => (
            <Chip key={id} selected={prefs.pace === id} onClick={() => void update({ pace: id })}>
              {label}
            </Chip>
          ))}
        </div>
        <p className="mt-1.5 text-[13px] text-muted">
          Slower adds a worked example when you ask for another explanation. Faster introduces each idea and goes straight to its question.
        </p>
      </fieldset>
      <fieldset>
        <legend className="text-sm font-medium">How ideas are explained first</legend>
        <div role="radiogroup" aria-label="Teaching style" className="mt-1.5 grid gap-2 sm:grid-cols-2">
          {[{ teaching_style: null, name: "Let the tutor choose", description: "Uses what has helped you before." }, ...(catalog?.teaching_styles ?? [])].map((s) => {
            const selected = (prefs.teaching_style ?? null) === s.teaching_style;
            return (
              <button
                key={s.teaching_style ?? "auto"}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => void update({ teaching_style: s.teaching_style })}
                className={`rounded-lg border-2 px-3 py-2 text-left ${selected ? "border-accent bg-accent/8" : "border-border hover:border-accent/60"}`}
              >
                <span className="block text-sm font-semibold">{s.name}</span>
                <span className="block text-[13px] text-muted">{s.description}</span>
              </button>
            );
          })}
        </div>
      </fieldset>
      <p className="text-[13px] text-muted">Changes apply from the next thing your tutor says.</p>
    </div>
  );
}
