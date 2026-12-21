/**
 * How open the tutor's mouth is right now (0-1), from the sound being played. Published as the CSS
 * variable `--mouth` on the document (SVG tutors) and as an event (the 3D rig). `data-lipsync` on
 * the document says whether the level follows real audio, so the characters know whether to use
 * it or their generic talking animation.
 */

export const MOUTH_EVENT = "classroom:mouth";

let lipsync = false;
let published = -1;

/**
 * Publish the mouth level. Writes go to the tutor SVGs only (never the document root, which would
 * restyle the whole page on every frame), and only when the level visibly changes.
 */
export function setMouth(level: number | null): void {
  if (typeof document === "undefined") return;
  const on = level !== null;
  if (on !== lipsync) {
    lipsync = on;
    if (on) document.documentElement.setAttribute("data-lipsync", "true");
    else document.documentElement.removeAttribute("data-lipsync");
  }
  const value = level === null ? 0 : Math.round(level * 20) / 20;
  if (on && Math.abs(value - published) < 0.05) return;
  published = on ? value : -1;
  for (const svg of document.querySelectorAll<SVGElement>(".tutor-svg")) {
    if (on) svg.style.setProperty("--mouth", value.toFixed(2));
    else svg.style.removeProperty("--mouth");
  }
  window.dispatchEvent(new CustomEvent<number | null>(MOUTH_EVENT, { detail: level === null ? null : value }));
}

let context: AudioContext | null = null;

function audioContext(): AudioContext | null {
  if (context) return context;
  const Ctor = typeof window === "undefined" ? undefined : window.AudioContext;
  if (!Ctor) return null;
  try {
    context = new Ctor();
  } catch {
    context = null;
  }
  return context;
}

/**
 * Follow the loudness of a playing audio element. Returns a function that stops following. If the
 * browser can't analyse audio, the element simply plays and the generic animation is used.
 */
export function followMouth(audio: HTMLAudioElement): () => void {
  const ctx = audioContext();
  if (!ctx || ctx.state !== "running") {
    void ctx?.resume().catch(() => {});
    return () => {};
  }
  let frame = 0;
  let analyser: AnalyserNode;
  let source: MediaElementAudioSourceNode;
  try {
    source = ctx.createMediaElementSource(audio);
    analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    source.connect(analyser);
    analyser.connect(ctx.destination);
  } catch {
    return () => {};
  }
  const samples = new Uint8Array(analyser.fftSize);
  let smooth = 0;
  let odd = false;
  const tick = () => {
    frame = requestAnimationFrame(tick);
    odd = !odd;
    if (odd) return; // about 30 updates a second is plenty for a mouth
    analyser.getByteTimeDomainData(samples);
    let sum = 0;
    for (const s of samples) sum += ((s - 128) / 128) ** 2;
    const level = Math.min(1, Math.sqrt(sum / samples.length) * 5);
    smooth = level > smooth ? level : smooth * 0.55 + level * 0.45; // open fast, close softly
    setMouth(smooth);
  };
  frame = requestAnimationFrame(tick);
  return () => {
    cancelAnimationFrame(frame);
    try {
      source.disconnect();
      analyser.disconnect();
    } catch {
      // already gone
    }
    setMouth(null);
  };
}
