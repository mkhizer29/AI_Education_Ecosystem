import { GraduationCap } from "lucide-react";
import { type ReactNode, useId } from "react";

/*
 * Decorative, lightweight "3D" illustrations: inline SVG with isometric geometry (computed with
 * x' = (x − y)·cos30°, y' = (x + y)·sin30° − z), layered gradients and CSS float animations that
 * are disabled under prefers-reduced-motion. No rendering library, no external assets.
 */

const fillBox = { transformBox: "fill-box", transformOrigin: "center" } as const;

function star(cx: number, cy: number, r: number) {
  return `M${cx},${cy - r} Q${cx},${cy} ${cx + r},${cy} Q${cx},${cy} ${cx},${cy + r} Q${cx},${cy} ${cx - r},${cy} Q${cx},${cy} ${cx},${cy - r}Z`;
}

/** Hero focal point: floating mortarboard above a stack of lavender books, with orb and formula card. */
export function HeroScene({ className = "" }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 440 380"
      className={className}
      aria-hidden="true"
      focusable="false"
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        <radialGradient id="hero-glow" cx="50%" cy="48%" r="52%">
          <stop offset="0%" stopColor="#ded3f5" stopOpacity="0.95" />
          <stop offset="60%" stopColor="#eee8fa" stopOpacity="0.55" />
          <stop offset="100%" stopColor="#f8f6fd" stopOpacity="0" />
        </radialGradient>
        <filter id="hero-blur" x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="9" />
        </filter>
        <filter id="hero-blur-sm" x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="5" />
        </filter>
        {/* Book 1 — deep purple */}
        <linearGradient id="b1-top" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#9c82d1" />
          <stop offset="100%" stopColor="#7257a8" />
        </linearGradient>
        <linearGradient id="b1-left" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#5f4793" />
          <stop offset="100%" stopColor="#6c53a2" />
        </linearGradient>
        <linearGradient id="b1-right" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#4f3c80" />
          <stop offset="100%" stopColor="#5a4488" />
        </linearGradient>
        {/* Book 2 — lilac */}
        <linearGradient id="b2-top" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#d9c9f6" />
          <stop offset="100%" stopColor="#b9a0e8" />
        </linearGradient>
        <linearGradient id="b2-left" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#9f84d6" />
          <stop offset="100%" stopColor="#ad93e0" />
        </linearGradient>
        <linearGradient id="b2-right" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#8b6fc8" />
          <stop offset="100%" stopColor="#9479cc" />
        </linearGradient>
        {/* Book 3 — lavender */}
        <linearGradient id="b3-top" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="100%" stopColor="#e6dcf8" />
        </linearGradient>
        <linearGradient id="b3-left" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#cdbdf0" />
          <stop offset="100%" stopColor="#d9ccf4" />
        </linearGradient>
        <linearGradient id="b3-right" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#bba6e9" />
          <stop offset="100%" stopColor="#c7b5ee" />
        </linearGradient>
        <linearGradient id="pages" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="100%" stopColor="#efe9fb" />
        </linearGradient>
        {/* Mortarboard */}
        <linearGradient id="cap-top" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#6a539b" />
          <stop offset="100%" stopColor="#3f305f" />
        </linearGradient>
        <linearGradient id="cap-side" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#2f2448" />
          <stop offset="100%" stopColor="#3a2c58" />
        </linearGradient>
        <linearGradient id="cap-skull" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor="#3b2d5c" />
          <stop offset="55%" stopColor="#5a4588" />
          <stop offset="100%" stopColor="#3b2d5c" />
        </linearGradient>
        {/* Glass orb */}
        <radialGradient id="orb" cx="35%" cy="30%" r="75%">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="45%" stopColor="#e9e0fa" />
          <stop offset="100%" stopColor="#b9a0e8" />
        </radialGradient>
      </defs>

      <ellipse cx="220" cy="196" rx="214" ry="176" fill="url(#hero-glow)" />

      {/* Book stack */}
      <g transform="translate(0 18)">
        <ellipse cx="220" cy="300" rx="168" ry="50" fill="#7257a8" opacity="0.2" filter="url(#hero-blur)" />

        <polygon points="264.8,315.4 75.7,230.1 75.7,256.1 264.8,341.4" fill="url(#b1-left)" />
        <polygon points="264.8,321.2 75.7,235.8 75.7,250.4 264.8,335.7" fill="url(#pages)" />
        <polygon points="364.3,241.9 264.8,315.4 264.8,341.4 364.3,267.9" fill="url(#b1-right)" />
        <polygon points="175.2,156.6 364.3,241.9 264.8,315.4 75.7,230.1" fill="url(#b1-top)" />

        <polygon points="235.3,289.7 110.0,190.2 110.0,212.2 235.3,311.7" fill="url(#b2-left)" />
        <polygon points="354.2,239.8 235.3,289.7 235.3,311.7 354.2,261.8" fill="url(#b2-right)" />
        <polygon points="354.2,244.7 235.3,294.5 235.3,306.9 354.2,257.0" fill="url(#pages)" />
        <polygon points="228.9,140.3 354.2,239.8 235.3,289.7 110.0,190.2" fill="url(#b2-top)" />

        <polygon points="235.1,257.1 99.0,183.8 99.0,203.8 235.1,277.1" fill="url(#b3-left)" />
        <polygon points="235.1,261.5 99.0,188.2 99.0,199.4 235.1,272.7" fill="url(#pages)" />
        <polygon points="323.7,202.2 235.1,257.1 235.1,277.1 323.7,222.2" fill="url(#b3-right)" />
        <polygon points="187.5,128.9 323.7,202.2 235.1,257.1 99.0,183.8" fill="url(#b3-top)" />
        {/* bookmark ribbon */}
        <path d="M268,232 l0,30 l7,-6 l7,10 l0,-30 z" fill="#9479cc" opacity="0.9" />

        {/* cap shadow on the top book, breathing with the float */}
        <ellipse
          cx="216"
          cy="190"
          rx="54"
          ry="18"
          fill="#5a4488"
          opacity="0.16"
          filter="url(#hero-blur-sm)"
          className="motion-safe:animate-shadow-breathe"
          style={fillBox}
        />
      </g>

      {/* Floating mortarboard */}
      <g transform="translate(0 -6)">
        <g className="motion-safe:animate-float">
          <path d="M170,118 L176,150 A44,17 0 0 0 264,150 L270,118 Z" fill="url(#cap-skull)" />
          <polygon points="325.7,105.0 220.0,166.0 220.0,173.0 325.7,112.0" fill="url(#cap-side)" />
          <polygon points="220.0,166.0 114.3,105.0 114.3,112.0 220.0,173.0" fill="#2a2040" />
          <polygon points="220.0,44.0 325.7,105.0 220.0,166.0 114.3,105.0" fill="url(#cap-top)" />
          <path d="M114.3,105 L220,44 L325.7,105" fill="none" stroke="#ffffff" strokeOpacity="0.22" strokeWidth="1.5" />
          <path d="M220,105 Q262,103 300,114 L300,146" fill="none" stroke="#ccb9ef" strokeWidth="2.5" strokeLinecap="round" />
          <circle cx="220" cy="105" r="5" fill="#ccb9ef" />
          <rect x="294.5" y="144" width="11" height="24" rx="4.5" fill="#b9a0e8" />
          <rect x="296.5" y="146" width="3" height="18" rx="1.5" fill="#ffffff" opacity="0.5" />
        </g>
      </g>

      {/* Glass orb */}
      <g className="motion-safe:animate-float-delayed">
        <circle cx="74" cy="122" r="30" fill="url(#orb)" />
        <circle cx="74" cy="122" r="30" fill="none" stroke="#ffffff" strokeOpacity="0.7" />
        <ellipse cx="64" cy="110" rx="10" ry="6" fill="#ffffff" opacity="0.85" transform="rotate(-25 64 110)" />
      </g>

      {/* Small floating cube */}
      <g className="motion-safe:animate-float-delayed">
        <polygon points="384,60 399.6,69 384,78 368.4,69" fill="#eee8fa" />
        <polygon points="368.4,69 384,78 384,96 368.4,87" fill="#ccb9ef" />
        <polygon points="384,78 399.6,69 399.6,87 384,96" fill="#b9a0e8" />
      </g>

      {/* Formula card */}
      {/* outer <g> positions (SVG attribute); inner <g> animates (CSS transform would override it) */}
      <g transform="translate(332 150) rotate(-6)">
        <g className="motion-safe:animate-float">
          <rect width="92" height="44" rx="12" fill="#ffffff" opacity="0.92" />
          <rect width="92" height="44" rx="12" fill="none" stroke="#ded3f5" />
          <text x="46" y="28" textAnchor="middle" fontSize="15" fontFamily="Georgia, serif" fontStyle="italic" fill="#5a4488">
            2x = 14
          </text>
        </g>
      </g>

      {/* Sparkles */}
      <path d={star(140, 52, 7)} fill="#b9a0e8" opacity="0.8" />
      <path d={star(358, 140, 5)} fill="#9479cc" opacity="0.6" />
      <path d={star(40, 210, 5)} fill="#ccb9ef" opacity="0.9" />
      <path d={star(300, 30, 4)} fill="#ccb9ef" opacity="0.9" />
    </svg>
  );
}

/** Small isometric card stack with an icon — used in empty and "coming soon" states. */
export function EmptyArt({ icon, className = "" }: { icon: ReactNode; className?: string }) {
  const raw = useId();
  const id = raw.replace(/[^a-zA-Z0-9_-]/g, "");
  return (
    <div className={`relative mx-auto h-28 w-36 ${className}`} aria-hidden>
      <svg viewBox="0 0 144 112" className="absolute inset-0 size-full">
        <defs>
          <linearGradient id={`${id}-a`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#ffffff" />
            <stop offset="100%" stopColor="#e6dcf8" />
          </linearGradient>
          <linearGradient id={`${id}-b`} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#ded3f5" />
            <stop offset="100%" stopColor="#ccb9ef" />
          </linearGradient>
          <filter id={`${id}-blur`}>
            <feGaussianBlur stdDeviation="4" />
          </filter>
        </defs>
        <ellipse cx="72" cy="98" rx="52" ry="10" fill="#7257a8" opacity="0.16" filter={`url(#${id}-blur)`} />
        <polygon points="72,52 124,74 72,96 20,74" fill={`url(#${id}-b)`} />
        <polygon points="20,74 72,96 72,100 20,78" fill="#b9a0e8" />
        <polygon points="72,96 124,74 124,78 72,100" fill="#9479cc" />
        <polygon points="72,38 124,60 72,82 20,60" fill={`url(#${id}-a)`} />
        <polygon points="20,60 72,82 72,86 20,64" fill="#d9ccf4" />
        <polygon points="72,82 124,60 124,64 72,86" fill="#c7b5ee" />
        <circle cx="118" cy="22" r="9" fill="#eee8fa" stroke="#ffffff" />
        <path d={star(26, 26, 5)} fill="#ccb9ef" />
      </svg>
      <span className="absolute top-[30%] left-1/2 grid size-11 -translate-x-1/2 place-items-center rounded-2xl bg-white text-lilac-600 shadow-[0_10px_24px_-10px_rgb(114_87_168/0.6)] motion-safe:animate-float">
        {icon}
      </span>
    </div>
  );
}

/** Product mark: gradient tile with a cap and a tiny glass highlight. */
export function BrandMark({ className = "" }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={`relative grid size-10 place-items-center rounded-2xl bg-gradient-to-br from-lilac-400 via-lilac-500 to-lilac-700 text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.45),0_10px_20px_-10px_rgb(114_87_168/0.9)] ${className}`}
    >
      <GraduationCap className="size-5" />
      <span className="absolute top-1.5 right-1.5 size-2 rounded-full bg-white/70" />
    </span>
  );
}

/** Small glass orb accent for cards. */
export function OrbAccent({ className = "" }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={`pointer-events-none absolute rounded-full bg-[radial-gradient(circle_at_35%_30%,#ffffff,#e9e0fa_45%,#b9a0e8)] shadow-[0_12px_30px_-12px_rgb(114_87_168/0.6)] motion-safe:animate-float-delayed ${className}`}
    />
  );
}
