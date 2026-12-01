"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";

import { STATE_LABEL, type CharacterState } from "../character/character-state";
import { SvgTutor } from "../character/svg-tutor";
import type { AvatarGesture } from "./turn-player";

/**
 * The tutor character, as one interface over interchangeable renderers.
 *
 * Every renderer receives the same `CharacterState` (from character-state.ts) and `talking`
 * flag; none of them read lesson data. Today: original SVG tutors (default) and the 3D rig from
 * the avatar studio (public/tutor-studio/avatar.html), which maps states onto its gestures. A
 * future 3D avatar is one more entry in CHARACTERS plus a renderer component.
 */

type Character =
  | { id: string; name: string; kind: "svg"; palette: string }
  | { id: string; name: string; kind: "3d"; rig: number };

export const CHARACTERS: Character[] = [
  { id: "nova", name: "Nova", kind: "svg", palette: "nova" },
  { id: "sage", name: "Sage", kind: "svg", palette: "sage" },
  { id: "pip", name: "Pip", kind: "svg", palette: "pip" },
  { id: "orbit-3d", name: "Orbit (3D)", kind: "3d", rig: 0 },
  { id: "clover-3d", name: "Clover (3D)", kind: "3d", rig: 1 },
  { id: "pixel-3d", name: "Pixel (3D)", kind: "3d", rig: 2 },
];

const preferenceKey = "classroom-tutor-character";
const preferenceChanged = "classroom:tutor-character";
let sessionSelection = CHARACTERS[0].id;

function selectedId(): string {
  try {
    const value = localStorage.getItem(preferenceKey);
    return value && CHARACTERS.some((c) => c.id === value) ? value : sessionSelection;
  } catch {
    return sessionSelection;
  }
}

function subscribe(refresh: () => void) {
  window.addEventListener("storage", refresh);
  window.addEventListener(preferenceChanged, refresh);
  return () => {
    window.removeEventListener("storage", refresh);
    window.removeEventListener(preferenceChanged, refresh);
  };
}

function useCharacter(): Character {
  const id = useSyncExternalStore(subscribe, selectedId, () => CHARACTERS[0].id);
  return CHARACTERS.find((c) => c.id === id) ?? CHARACTERS[0];
}

/** 3D rig gestures for a character state. */
function rigGesture(state: CharacterState): AvatarGesture {
  if (state === "writing") return "write";
  if (state === "pointing") return "point";
  if (state === "happy" || state === "encouraging") return "nod";
  return "idle";
}

function Rig3D({ rig, state, talking, name, className }: {
  rig: number;
  state: CharacterState;
  talking: boolean;
  name: string;
  className: string;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const post = () => {
    const win = frame.current?.contentWindow;
    if (!win) return;
    win.postMessage({ type: "tutor-speaking", active: talking }, location.origin);
    win.postMessage({ type: "board-gesture", gesture: rigGesture(state) }, location.origin);
  };
  useEffect(post);
  return (
    <iframe
      ref={frame}
      title={`${name}, your tutor (3D character)`}
      src={`/tutor-studio/avatar.html?id=${rig}&board`}
      className={`border-0 ${className}`}
      tabIndex={-1}
      onLoad={post}
    />
  );
}

/** Renders the chosen character in a state. `size` is the SVG width in px. */
export function TutorCharacter({
  state,
  talking,
  size = 150,
}: {
  state: CharacterState;
  talking: boolean;
  size?: number;
}) {
  const character = useCharacter();
  if (character.kind === "3d") {
    return (
      <Rig3D
        rig={character.rig}
        state={state}
        talking={talking}
        name={character.name}
        className="h-44 w-40"
      />
    );
  }
  return (
    <SvgTutor
      state={state}
      talking={talking}
      palette={character.palette}
      size={size}
      title={`${character.name}, your tutor: ${STATE_LABEL[state].toLowerCase()}`}
    />
  );
}

export function TutorAvatar({
  state,
  talking,
  status,
  playing,
  onSkip,
  layout = "strip",
}: {
  state: CharacterState;
  talking: boolean;
  status: string;
  playing: boolean;
  onSkip: () => void;
  /** strip: a row above a chat; figure: character + picker; board: standing at the whiteboard. */
  layout?: "strip" | "figure" | "board";
}) {
  if (layout === "board") {
    return (
      <div className="pointer-events-none flex select-none flex-col items-end" data-character-state={state}>
        <TutorCharacter state={state} talking={talking} size={150} />
        <p className="sr-only" aria-live="polite">
          {status}
        </p>
      </div>
    );
  }

  if (layout === "figure") {
    return (
      <figure className="flex shrink-0 flex-col items-center gap-1.5" data-character-state={state}>
        <TutorCharacter state={state} talking={talking} size={96} />
        <figcaption className="sr-only" aria-live="polite">
          {status}
        </figcaption>
        <CharacterPicker />
      </figure>
    );
  }

  return (
    <div
      className="flex shrink-0 items-center gap-3 border-b border-border bg-[var(--background)] px-3 py-2"
      data-character-state={state}
    >
      <TutorCharacter state={state} talking={talking} size={72} />
      <div className="min-w-0 flex-1 space-y-1.5">
        <p className="text-sm text-muted" aria-live="polite">
          {status}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <CharacterPicker />
          {playing && (
            <button
              type="button"
              onClick={onSkip}
              className="rounded border border-border px-2 py-0.5 text-xs text-muted hover:border-accent hover:text-foreground"
            >
              Skip to the end
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** Choose the tutor character (remembered per browser). */
export function CharacterPicker() {
  const character = useCharacter();
  return (
    <label className="flex items-center gap-1.5 text-xs text-muted">
      Character
      <select
        aria-label="Tutor character"
        className="rounded border border-border bg-surface px-1.5 py-0.5 text-xs text-foreground"
        value={character.id}
        onChange={(event) => {
          sessionSelection = event.target.value;
          try {
            localStorage.setItem(preferenceKey, event.target.value);
          } catch {
            // Keep the in-memory choice when browser storage is disabled.
          }
          window.dispatchEvent(new Event(preferenceChanged));
        }}
      >
        {CHARACTERS.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
    </label>
  );
}
