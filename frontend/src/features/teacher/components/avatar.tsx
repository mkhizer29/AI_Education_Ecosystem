import { initials } from "../lib/format";

// Brand tints: lavender, gold, mint and peach (matching the art-tile fills).
const tints = [
  "bg-[#e4dcff] text-brand-900",
  "bg-[#ffe7a8] text-amber-900",
  "bg-[#c9f5e6] text-emerald-900",
  "bg-[#ffd9cc] text-orange-900",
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
