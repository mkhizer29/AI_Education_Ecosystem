"use client";

import { useEffect, useRef, useSyncExternalStore } from "react";

const characters = ["Orbit", "Clover", "Pixel"] as const;
const preferenceKey = "aurora-studio-tutor";
let sessionSelection = 0;
const preferenceChanged = "aurora:tutor-changed";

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

/** The avatar follows the existing speech hook without starting a second voice or lesson session. */
export function TutorAvatar({ speaking }: { speaking: boolean }) {
  const saved = useSyncExternalStore(subscribe, selectedCharacter, () => 0);
  const frame = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    frame.current?.contentWindow?.postMessage({ type: "tutor-speaking", active: speaking }, location.origin);
  }, [speaking, saved]);

  return (
    <div className="flex shrink-0 items-center gap-3 border-b border-border bg-sky-50 px-3 py-2 text-slate-800">
      <iframe
        ref={frame}
        title={characters[saved] + " interactive 3D avatar"}
        src={`/tutor-studio/avatar.html?id=${saved}`}
        className="h-28 w-32 max-w-[45%] rounded-xl border-0"
        onLoad={() => frame.current?.contentWindow?.postMessage({ type: "tutor-speaking", active: speaking }, location.origin)}
      />
      <div className="min-w-0">
        <label className="block text-sm font-semibold">
          Tutor character
          <select
            className="mt-1 block rounded-lg border border-slate-300 bg-white px-2 py-1 text-sm"
            value={saved}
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
            {characters.map((name, index) => <option key={name} value={index}>{name}</option>)}
          </select>
        </label>
        <a className="mt-2 inline-block text-sm font-medium text-sky-800 underline" href="/tutor-studio/index.html">
          Open guided studio
        </a>
      </div>
    </div>
  );
}
