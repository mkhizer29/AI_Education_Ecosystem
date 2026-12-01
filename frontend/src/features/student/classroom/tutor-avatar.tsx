"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type RefObject } from "react";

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

function Rig3D({ rig, state, talking, name, className, aim }: {
  rig: number;
  state: CharacterState;
  talking: boolean;
  name: string;
  className: string;
  aim: number | null;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const post = () => {
    const win = frame.current?.contentWindow;
    if (!win) return;
    win.postMessage({ type: "tutor-speaking", active: talking }, location.origin);
    win.postMessage({ type: "board-gesture", gesture: rigGesture(state), aim }, location.origin);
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
  aim = null,
}: {
  state: CharacterState;
  talking: boolean;
  size?: number;
  /** Marker-arm angle towards the active board item (see SvgTutor); null = default poses. */
  aim?: number | null;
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
        aim={aim}
      />
    );
  }
  return (
    <SvgTutor
      state={state}
      talking={talking}
      palette={character.palette}
      size={size}
      aim={aim}
      title={`${character.name}, your tutor: ${STATE_LABEL[state].toLowerCase()}`}
    />
  );
}

/** Where the marker shoulder sits inside the character, as a fraction of its box. */
const SHOULDER = { x: 41.5 / 160, y: 138 / 200 };

/** Arm angle (degrees, 0 = down, 90 = towards the board, 180 = up) from shoulder to target. */
export function aimAngle(shoulder: { x: number; y: number }, target: { x: number; y: number }): number {
  let deg = (Math.atan2(-(target.x - shoulder.x), target.y - shoulder.y) * 180) / Math.PI;
  if (deg < -90) deg += 360; // above and slightly to the right: keep going "up", not "down"
  return Math.min(205, Math.max(35, deg));
}

/**
 * Follows the board's active item (`[data-board-active]`: the line being written, the label just
 * drawn) and returns the angle from the character's shoulder to it. Re-measured when the board
 * changes, scrolls or resizes, so it works at any screen size.
 */
function useBoardAim(anchor: RefObject<HTMLElement | null>): number | null {
  const [aim, setAim] = useState<number | null>(null);
  useEffect(() => {
    const el = anchor.current;
    const board = el?.closest("[data-board-root]");
    if (!el || !board) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const target = board.querySelector("[data-board-active]");
      const body = el.querySelector("svg, iframe") ?? el;
      if (!target) return setAim(null);
      const t = target.getBoundingClientRect();
      const me = body.getBoundingClientRect();
      if (t.width === 0 && t.height === 0) return setAim(null);
      const shoulder = { x: me.left + me.width * SHOULDER.x, y: me.top + me.height * SHOULDER.y };
      const next = aimAngle(shoulder, { x: t.left + t.width / 2, y: t.top + t.height / 2 });
      setAim((prev) => (prev !== null && Math.abs(prev - next) < 1.5 ? prev : next));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    schedule();
    const changes = new MutationObserver(schedule);
    changes.observe(board, { subtree: true, childList: true, attributes: true, attributeFilter: ["data-board-active"] });
    const resize = new ResizeObserver(schedule);
    resize.observe(board);
    board.addEventListener("scroll", schedule, { capture: true, passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      cancelAnimationFrame(frame);
      changes.disconnect();
      resize.disconnect();
      board.removeEventListener("scroll", schedule, { capture: true });
      window.removeEventListener("resize", schedule);
    };
  }, [anchor]);
  return aim;
}

/** The character standing at the whiteboard; its marker hand follows the active item. */
function BoardPresenter({ state, talking, status }: { state: CharacterState; talking: boolean; status: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const aim = useBoardAim(ref);
  return (
    <div
      ref={ref}
      className="pointer-events-none flex select-none flex-col items-end"
      data-character-state={state}
      data-aim={aim === null ? undefined : Math.round(aim)}
    >
      <TutorCharacter state={state} talking={talking} size={150} aim={aim} />
      <p className="sr-only" aria-live="polite">
        {status}
      </p>
    </div>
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
  if (layout === "board") return <BoardPresenter state={state} talking={talking} status={status} />;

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
