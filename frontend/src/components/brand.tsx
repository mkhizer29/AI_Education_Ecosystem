import Link from "next/link";

/**
 * One logo system for the whole product: the yellow graduation-cap tile + "AI Learn" wordmark,
 * with an optional role label ("Student workspace", "Teacher workspace").
 * "AI Education Ecosystem" stays the project name in metadata and supporting copy.
 */
export function BrandMark({ className = "size-9" }: { className?: string }) {
  return (
    <span aria-hidden className={`grid shrink-0 place-items-center rounded-xl bg-yellow-300 text-teal-950 ${className}`}>
      <svg viewBox="0 0 24 24" className="size-[58%]" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 8l9-4 9 4-9 4zM7 10v5c0 1.5 2.2 3 5 3s5-1.5 5-3v-5" />
      </svg>
    </span>
  );
}

export function Wordmark({ role, tone = "dark" }: { role?: string; tone?: "dark" | "light" }) {
  return (
    <span className="leading-tight">
      <span className={`block text-[15px] font-semibold tracking-tight ${tone === "light" ? "text-white" : "text-[#12302b]"}`}>
        AI Learn
      </span>
      {role && (
        <span className={`block text-[11px] font-medium ${tone === "light" ? "text-teal-50/60" : "text-[#5f6f6a]"}`}>{role}</span>
      )}
    </span>
  );
}

/** Mark + wordmark. Links to the home page unless `href` is given (or null for no link). */
export function Brand({
  role,
  tone = "dark",
  href = "/",
  markClassName,
  onNavigate,
}: {
  role?: string;
  tone?: "dark" | "light";
  href?: string | null;
  markClassName?: string;
  onNavigate?: () => void;
}) {
  const content = (
    <span className="flex items-center gap-2.5">
      <BrandMark className={markClassName} />
      <Wordmark role={role} tone={tone} />
    </span>
  );
  if (href === null) return content;
  return (
    <Link
      href={href}
      onClick={onNavigate}
      aria-label={role ? `AI Learn ${role.toLowerCase()} — home` : "AI Learn home"}
      className="rounded-xl focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-yellow-300"
    >
      {content}
    </Link>
  );
}
