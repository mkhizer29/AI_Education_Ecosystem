import { initials } from "../lib/format";

const tints = [
  "from-lilac-200 to-lilac-300 text-lilac-800",
  "from-[#e9e2fb] to-[#d7c9f6] text-lilac-700",
  "from-[#f1e9fb] to-[#e2d0f6] text-[#6a3f99]",
  "from-[#e6e6fb] to-[#cfcff4] text-[#4b4797]",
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
      className={`grid shrink-0 place-items-center rounded-full bg-gradient-to-br font-semibold shadow-[inset_0_1px_0_rgb(255_255_255/0.8)] ring-2 ring-white ${dims} ${tintFor(seed ?? name)}`}
    >
      {initials(name)}
    </span>
  );
}
