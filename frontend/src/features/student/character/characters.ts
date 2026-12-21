"use client";

import { useSyncExternalStore } from "react";

/**
 * The tutor characters a student can choose from, and which one is chosen (remembered per
 * browser). A character is only an appearance: any character can have any voice, personality and
 * teaching style.
 */

export type Character = {
  id: string;
  name: string;
  /** One line about how they look and move. */
  intro: string;
} & ({ kind: "svg"; palette: string } | { kind: "3d"; rig: number; poster: string });

export const CHARACTERS: Character[] = [
  {
    id: "nova",
    name: "Nova",
    intro: "Drawn by hand, violet jumper, very expressive face.",
    kind: "svg",
    palette: "nova",
  },
  {
    id: "sage",
    name: "Sage",
    intro: "Drawn by hand, round glasses and a teal jumper.",
    kind: "svg",
    palette: "sage",
  },
  {
    id: "pip",
    name: "Pip",
    intro: "Drawn by hand, red bun, pink top, full of energy.",
    kind: "svg",
    palette: "pip",
  },
  {
    id: "orbit-3d",
    name: "Orbit",
    intro: "A 3D robot with an orange antenna and a screen for a face.",
    kind: "3d",
    rig: 0,
    poster: "/tutor-studio/tutor0.webp",
  },
  {
    id: "clover-3d",
    name: "Clover",
    intro: "A 3D robot in mint green, with bunny ears.",
    kind: "3d",
    rig: 1,
    poster: "/tutor-studio/tutor1.webp",
  },
  {
    id: "pixel-3d",
    name: "Pixel",
    intro: "A 3D robot in warm orange, with cat ears.",
    kind: "3d",
    rig: 2,
    poster: "/tutor-studio/tutor2.webp",
  },
];

const KEY = "classroom-tutor-character";
const EVENT = "classroom:tutor-character";
let sessionSelection = CHARACTERS[0].id;

function selectedId(): string {
  try {
    const value = localStorage.getItem(KEY);
    return value && CHARACTERS.some((c) => c.id === value) ? value : sessionSelection;
  } catch {
    return sessionSelection;
  }
}

function subscribe(refresh: () => void) {
  window.addEventListener("storage", refresh);
  window.addEventListener(EVENT, refresh);
  return () => {
    window.removeEventListener("storage", refresh);
    window.removeEventListener(EVENT, refresh);
  };
}

const VISIBILITY = "classroom-avatar-hidden";
let hiddenInMemory = false;

function avatarHidden(): boolean {
  try {
    return localStorage.getItem(VISIBILITY) === "true";
  } catch {
    return hiddenInMemory;
  }
}

export function setAvatarHidden(hidden: boolean): void {
  hiddenInMemory = hidden;
  try {
    localStorage.setItem(VISIBILITY, String(hidden));
  } catch {
    // Still applies to this lesson if storage is unavailable.
  }
  window.dispatchEvent(new Event(EVENT));
}

export function useAvatarHidden(): boolean {
  return useSyncExternalStore(subscribe, avatarHidden, () => false);
}

export function selectCharacter(id: string): void {
  if (!CHARACTERS.some((c) => c.id === id)) return;
  sessionSelection = id;
  try {
    localStorage.setItem(KEY, id);
  } catch {
    // Keep the in-memory choice when browser storage is disabled.
  }
  window.dispatchEvent(new Event(EVENT));
}

export function useCharacter(): Character {
  const id = useSyncExternalStore(subscribe, selectedId, () => CHARACTERS[0].id);
  return CHARACTERS.find((c) => c.id === id) ?? CHARACTERS[0];
}
