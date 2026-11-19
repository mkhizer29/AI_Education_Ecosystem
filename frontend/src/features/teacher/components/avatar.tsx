import { initials } from "../lib/format";

// Brand tints: sage, teal, sun and peach (matching the sticker fills).
const tints = [
  "bg-[#ccfbf1] text-teal-900",
  "bg-[#fde68a] text-amber-900",
  "bg-[#e0ece5] text-brand-800",
  "bg-[#fed7aa] text-orange-900",
];

function tintFor(seed: string): string {
  let hash = 0;
  for (const ch of seed) hash = (hash * 31 + ch.charCodeAt(0)) | 0;
  return tints[Math.abs(hash) % tints.length];
}

export function Avatar({
  name,
  seed,
  size = "md",
}: {
  name: string;
  seed?: string;
  size?: "sm" | "md" | "lg";
}) {
  const dims = size === "sm" ? "size-7 text-[11px]" : size === "lg" ? "size-12 text-base" : "size-9 text-xs";
  return (
    <span
      aria-hidden
      className={`grid shrink-0 place-items-center rounded-full font-semibold ring-2 ring-white ${dims} ${tintFor(seed ?? name)}`}
    >
      {initials(name)}
    </span>
  );
}
