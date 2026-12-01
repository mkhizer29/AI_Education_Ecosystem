import Link from "next/link";

/**
 * One logo system for the whole product: a flat ink graduation-cap tile + "Classroom" wordmark,
 * with an optional role label ("Student workspace", "Teacher workspace").
 * "AI Education Ecosystem" stays the project name in metadata and supporting copy.
 */
export function BrandMark({ className = "size-9" }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={`relative grid shrink-0 place-items-center rounded-md bg-brand-600 text-white ${className}`}
    >
      <svg viewBox="0 0 24 24" className="size-[58%]" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M3 8l9-4 9 4-9 4zM7 10v5c0 1.5 2.2 3 5 3s5-1.5 5-3v-5" />
      </svg>
    </span>
  );
}

type Tone = "dark" | "light" | "theme";

const NAME_TONE: Record<Tone, string> = { dark: "text-ink", light: "text-white", theme: "text-[var(--foreground)]" };
const ROLE_TONE: Record<Tone, string> = { dark: "text-ink-soft", light: "text-white/60", theme: "text-[var(--muted)]" };

/** `theme` follows the area's own colour tokens (the student area switches with the OS theme). */
export function Wordmark({ role, tone = "dark" }: { role?: string; tone?: Tone }) {
  return (
    <span className="leading-tight">
      <span className={`block font-display text-[17px] font-semibold ${NAME_TONE[tone]}`}>
        Classroom
      </span>
      {role && (
        <span className={`block text-[11px] font-medium ${ROLE_TONE[tone]}`}>{role}</span>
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
  tone?: Tone;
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
      aria-label={role ? `Classroom ${role.toLowerCase()} — home` : "Classroom home"}
      className="rounded-xl focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-500"
    >
      {content}
    </Link>
  );
}
