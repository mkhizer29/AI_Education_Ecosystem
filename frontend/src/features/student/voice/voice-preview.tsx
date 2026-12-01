"use client";

import { useEffect, useRef, useState } from "react";

import { voiceFor } from "../classroom/turn-player";
import {
  getSpeechSynthesis,
  pickVoice,
  preferredVoiceURI,
  setPreferredVoiceURI,
  SpeechPlayer,
} from "./speech-synthesis";

/**
 * Hear the tutor before (or during) a lesson: pick one of the browser's voices and play sample
 * lines in the tones the tutor really uses (explaining, asking, reacting to a mistake,
 * celebrating), at the current personality's rate and pitch. The choice is remembered and used
 * for the lesson. Speech is the browser's own text-to-speech, so voices differ by device.
 */

const SAMPLES: { tone: string; label: string; text: string; speech?: string }[] = [
  {
    tone: "neutral",
    label: "Explaining",
    text: "Let's draw an animal cell. This is the nucleus. It contains DNA, which controls the cell.",
    speech: "Let's draw an animal cell. This is the nucleus. It contains D N A, which controls the cell.",
  },
  { tone: "curious", label: "Asking", text: "A cell needs more energy for movement. Which organelle helps, and why?" },
  {
    tone: "encouraging",
    label: "After a mistake",
    text: "You're right that the nucleus controls the cell. But look back at the mitochondria: that's where respiration releases energy.",
  },
  { tone: "celebrating", label: "Celebrating", text: "Yes! The mitochondria. That's exactly it." },
];

export function VoicePreview({ personality, onBeforePlay }: { personality?: string; onBeforePlay?: () => void }) {
  const [open, setOpen] = useState(false);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [chosen, setChosen] = useState<string>(() => preferredVoiceURI() ?? "");
  const [playing, setPlaying] = useState<number | null>(null);
  const player = useRef<SpeechPlayer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const supported = typeof window !== "undefined" && getSpeechSynthesis() !== null;

  useEffect(() => {
    const s = getSpeechSynthesis();
    if (!open || !s) return;
    const load = () => setVoices(s.synth.getVoices().filter((v) => v.lang.toLowerCase().startsWith("en")));
    load();
    s.synth.addEventListener?.("voiceschanged", load);
    player.current = new SpeechPlayer(s.synth, s.Utterance, {
      onChange: () => {},
      onError: () => setError("This voice could not play. Choose another voice or try again."),
    });
    return () => {
      s.synth.removeEventListener?.("voiceschanged", load);
      player.current?.dispose();
      player.current = null;
      setPlaying(null);
    };
  }, [open]);


  const automatic = pickVoice(voices);
  const playFrom = (index: number, chain: boolean) => {
    const sample = SAMPLES[index];
    if (!player.current || !sample) return setPlaying(null);
    setError(null);
    setPlaying(index);
    player.current.speak(
      `voice-preview#${index}`,
      sample.speech ?? sample.text,
      (succeeded) => (succeeded && chain && index + 1 < SAMPLES.length ? playFrom(index + 1, true) : setPlaying(null)),
      voiceFor(personality, sample.tone),
    );
  };
  const stop = () => {
    if (player.current?.currentId) player.current.stop();
    setPlaying(null);
  };
  const base = voiceFor(personality, "neutral");

  return (
    <div className="relative">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          if (open) stop();
          setError(null);
          setOpen(!open);
        }}
        className="rounded-md px-2 py-1 text-xs font-medium text-muted hover:bg-border/50 hover:text-foreground"
      >
        Voice
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Tutor voice"
          className="absolute right-0 top-full z-30 mt-1 w-[min(20rem,calc(100vw-2rem))] space-y-3 rounded-lg border border-border bg-surface p-3 text-sm shadow-lg"
        >
          <label className="block space-y-1">
            <span className="text-xs text-muted">Voice</span>
            <select
              aria-label="Tutor voice"
              className="w-full rounded border border-border bg-surface px-2 py-1 text-sm text-foreground"
              disabled={!supported}
              value={chosen}
              onChange={(e) => {
                stop();
                setError(null);
                setChosen(e.target.value);
                setPreferredVoiceURI(e.target.value || null);
              }}
            >
              <option value="">Automatic{automatic ? ` (${automatic.name})` : ""}</option>
              {voices.map((v) => (
                <option key={v.voiceURI} value={v.voiceURI}>
                  {v.name} · {v.lang}
                  {v.localService ? "" : " · online"}
                </option>
              ))}
            </select>
          </label>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!supported}
              onClick={() => {
                if (playing !== null) return stop();
                onBeforePlay?.();
                playFrom(0, true);
              }}
              className="rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90"
            >
              {playing !== null ? "Stop" : "Play sample"}
            </button>
            <span className="text-xs text-muted">
              Rate {base.rate.toFixed(2)} · pitch {base.pitch.toFixed(2)}
            </span>
          </div>

          {(!supported || error) && (
            <p role="status" className="text-xs text-muted">
              {error ?? "Speech playback is unavailable in this browser. You can read the samples below."}
            </p>
          )}
          <ol className="space-y-1.5">
            {SAMPLES.map((s, i) => (
              <li key={s.label}>
                <button
                  type="button"
                  disabled={!supported}
                  onClick={() => {
                    onBeforePlay?.();
                    playFrom(i, false);
                  }}
                  className={`w-full rounded-md border px-2 py-1.5 text-left text-xs ${playing === i ? "border-accent bg-accent/10" : "border-border hover:border-accent"}`}
                >
                  <span className="font-semibold">{s.label}</span>
                  <span className="block text-muted">{s.text}</span>
                </button>
              </li>
            ))}
          </ol>
          <p className="text-[11px] leading-snug text-muted">
            Uses your browser&apos;s built-in voices, so it sounds different on other devices. The mouth movement is
            approximate, not lip-sync.
          </p>
        </div>
      )}
    </div>
  );
}
