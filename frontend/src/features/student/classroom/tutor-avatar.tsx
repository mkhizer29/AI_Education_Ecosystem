"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";

import type { AvatarGesture } from "./turn-player";

/**
 * The 3D tutor character (WebGL rig in public/tutor-studio/avatar.html, from the avatar
 * studio work). Driven by the live lesson: `talking` moves the mouth, `gesture` makes it write,
 * point or nod in step with the tutor's beats. The chosen character is remembered per browser.
 */

const characters = ["Orbit", "Clover", "Pixel"] as const;
const preferenceKey = "aurora-studio-tutor"; // shared with the avatar studio
const preferenceChanged = "aurora:tutor-changed";
let sessionSelection = 0;

function selectedCharacter() {
  try {
    const value = Number(localStorage.getItem(preferenceKey));
    return Number.isInteger(value) && characters[value] ? value : 0;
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

export function TutorAvatar({
  talking,
  gesture,
  status,
  playing,
  onSkip,
  layout = "strip",
}: {
  talking: boolean;
  gesture: AvatarGesture;
  status: string;
  playing: boolean;
  onSkip: () => void;
  /** strip: a row above a chat; figure: character + picker; board: standing at the whiteboard. */
  layout?: "strip" | "figure" | "board";
}) {
  const character = useSyncExternalStore(subscribe, selectedCharacter, () => 0);
  const frame = useRef<HTMLIFrameElement>(null);

  const post = () => {
    const win = frame.current?.contentWindow;
    if (!win) return;
    win.postMessage({ type: "tutor-speaking", active: talking }, location.origin);
    win.postMessage({ type: "board-gesture", gesture }, location.origin);
  };
  useEffect(post);

  const picker = (
    <select
      aria-label="Tutor character"
      className="rounded border border-border bg-surface px-1.5 py-0.5 text-xs text-foreground"
      value={character}
      onChange={(event) => {
        sessionSelection = Number(event.target.value);
        try {
          localStorage.setItem(preferenceKey, event.target.value);
        } catch {
          // Keep the in-memory choice when browser storage is disabled.
        }
        window.dispatchEvent(new Event(preferenceChanged));
      }}
    >
      {characters.map((name, index) => (
        <option key={name} value={index}>
          {name}
        </option>
      ))}
    </select>
  );

  if (layout === "board") {
    return (
      <div className="pointer-events-none select-none">
        <iframe
          ref={frame}
          title={`${characters[character]}, your tutor, at the whiteboard`}
          src={`/tutor-studio/avatar.html?id=${character}&board`}
          className="h-44 w-40 border-0"
          tabIndex={-1}
          onLoad={post}
        />
        <p className="sr-only" aria-live="polite">
          {status}
        </p>
      </div>
    );
  }

  if (layout === "figure") {
    return (
      <figure className="flex shrink-0 flex-col items-center gap-1.5">
        <iframe
          ref={frame}
          title={`${characters[character]}, your tutor (3D character)`}
          src={`/tutor-studio/avatar.html?id=${character}&board`}
          className="h-28 w-28 border-0"
          onLoad={post}
        />
        <figcaption className="sr-only" aria-live="polite">
          {status}
        </figcaption>
        {picker}
      </figure>
    );
  }

  return (
    <div className="flex shrink-0 items-center gap-3 border-b border-border bg-[var(--background)] px-3 py-2">
      <iframe
        ref={frame}
        title={`${characters[character]}, your tutor (3D character)`}
        src={`/tutor-studio/avatar.html?id=${character}&board`}
        className="h-24 w-28 shrink-0 border-0"
        onLoad={post}
      />
      <div className="min-w-0 flex-1 space-y-1.5">
        <p className="text-sm text-muted" aria-live="polite">
          {status}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-xs text-muted">
            Character
            <select
              className="rounded border border-border bg-surface px-1.5 py-0.5 text-xs text-foreground"
              value={character}
              onChange={(event) => {
                sessionSelection = Number(event.target.value);
                try {
                  localStorage.setItem(preferenceKey, event.target.value);
                } catch {
                  // Keep the in-memory choice when browser storage is disabled.
                }
                window.dispatchEvent(new Event(preferenceChanged));
              }}
            >
              {characters.map((name, index) => (
                <option key={name} value={index}>
                  {name}
                </option>
              ))}
            </select>
          </label>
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

/** Choose the tutor character (shared with the avatar on the board). */
export function CharacterPicker() {
  const character = useSyncExternalStore(subscribe, selectedCharacter, () => 0);
  return (
    <label className="flex items-center gap-1.5 text-xs text-muted">
      Character
      <select
        className="rounded border border-border bg-surface px-1.5 py-0.5 text-xs text-foreground"
        value={character}
        onChange={(event) => {
          sessionSelection = Number(event.target.value);
          try {
            localStorage.setItem(preferenceKey, event.target.value);
          } catch {
            // Keep the in-memory choice when browser storage is disabled.
          }
          window.dispatchEvent(new Event(preferenceChanged));
        }}
      >
        {characters.map((name, index) => (
          <option key={name} value={index}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}
