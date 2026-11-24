import { LoaderCircle } from "lucide-react";
import Link from "next/link";
import type { ButtonHTMLAttributes, ComponentProps, ReactNode } from "react";

/**
 * Brand buttons. `primary` = deep forest on light surfaces; `sun` = yellow for the main action on
 * dark-teal surfaces (as in the student area); `secondary`/`soft`/`ghost` for quieter actions.
 */
type Variant = "primary" | "sun" | "secondary" | "soft" | "ghost";
type Size = "sm" | "md" | "icon";

const base =
  "inline-flex shrink-0 items-center justify-center gap-2 rounded-full font-medium whitespace-nowrap " +
  "transition duration-200 ease-out focus-visible:outline-none focus-visible:ring-2 " +
  "focus-visible:ring-brand-500 focus-visible:ring-offset-2 focus-visible:ring-offset-white " +
  "disabled:pointer-events-none disabled:opacity-50";

const variants: Record<Variant, string> = {
  primary:
    "bg-brand-900 text-white shadow-[0_10px_22px_-12px_rgb(15_59_56/0.9)] hover:bg-brand-800 " +
    "motion-safe:hover:-translate-y-px",
  sun:
    "bg-yellow-300 text-teal-950 shadow-[0_10px_22px_-12px_rgb(202_138_4/0.9)] hover:bg-yellow-200 " +
    "focus-visible:ring-yellow-300 focus-visible:ring-offset-brand-900 motion-safe:hover:-translate-y-px",
  secondary: "bg-white text-brand-800 ring-1 ring-inset ring-line hover:bg-paper hover:ring-brand-300",
  soft: "bg-brand-100 text-brand-800 hover:bg-brand-200/80",
  ghost: "text-ink-muted hover:bg-brand-50 hover:text-ink",
};

const sizes: Record<Size, string> = {
  sm: "h-9 px-3.5 text-[13px]",
  md: "h-11 px-5 text-sm",
  icon: "h-10 w-10",
};

export function buttonClass(variant: Variant = "primary", size: Size = "md", extra = "") {
  return `${base} ${variants[variant]} ${sizes[size]} ${extra}`;
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant;
  size?: Size;
  loading?: boolean;
  icon?: ReactNode;
};

export function Button({
  variant = "primary",
  size = "md",
  loading = false,
  icon,
  className = "",
  children,
  disabled,
  type = "button",
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      className={buttonClass(variant, size, className)}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...rest}
    >
      {loading ? <LoaderCircle className="size-4 motion-safe:animate-spin" aria-hidden /> : icon}
      {children}
    </button>
  );
}

type ButtonLinkProps = ComponentProps<typeof Link> & {
  variant?: Variant;
  size?: Size;
  icon?: ReactNode;
};

export function ButtonLink({
  variant = "primary",
  size = "md",
  icon,
  className = "",
  children,
  ...rest
}: ButtonLinkProps) {
  return (
    <Link className={buttonClass(variant, size, className)} {...rest}>
      {icon}
      {children}
    </Link>
  );
}
