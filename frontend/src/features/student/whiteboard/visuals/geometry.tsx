"use client";

/**
 * Simple geometry diagrams from a structured spec (points, segments, polygons, circles,
 * right-angle markers, labels). Coordinates are in a 0–10 box with y pointing up.
 */
export type GeometrySpec = {
  points: { id: string; x: number; y: number; label?: string }[];
  segments: { from: string; to: string; label?: string }[];
  polygons: { points: string[] }[];
  circles: { center: string; radius: number }[];
  right_angles: { vertex: string; a: string; b: string }[];
};

const SIZE = 400;
const PAD = 30;
const s = (v: number) => PAD + (v / 10) * (SIZE - 2 * PAD);
const sy = (v: number) => SIZE - s(v);

export function GeometryView({ spec, title }: { spec: GeometrySpec; title: string }) {
  const at = new Map(spec.points.map((p) => [p.id, p]));
  const P = (id: string) => at.get(id);

  return (
    <figure className="overflow-hidden rounded-2xl border border-border bg-surface">
      <svg viewBox={`0 0 ${SIZE} ${SIZE}`} role="img" aria-label={title} className="mx-auto block h-auto w-full max-w-md" data-testid="geometry">
        {spec.polygons.map((poly, i) => {
          const pts = poly.points.map(P).filter((p): p is NonNullable<typeof p> => !!p);
          return (
            <polygon
              key={`poly${i}`}
              points={pts.map((p) => `${s(p.x)},${sy(p.y)}`).join(" ")}
              className="fill-brand-100/70 stroke-brand-800 dark:fill-brand-900/40 dark:stroke-brand-200"
              strokeWidth={2}
            />
          );
        })}
        {spec.circles.map((c, i) => {
          const centre = P(c.center);
          if (!centre) return null;
          return (
            <circle key={`c${i}`} cx={s(centre.x)} cy={sy(centre.y)} r={(c.radius / 10) * (SIZE - 2 * PAD)} fill="none" className="stroke-brand-800 dark:stroke-brand-200" strokeWidth={2} />
          );
        })}
        {spec.segments.map((seg, i) => {
          const a = P(seg.from);
          const b = P(seg.to);
          if (!a || !b) return null;
          return (
            <g key={`s${i}`}>
              <line x1={s(a.x)} y1={sy(a.y)} x2={s(b.x)} y2={sy(b.y)} className="stroke-brand-900 dark:stroke-brand-100" strokeWidth={2.5} strokeLinecap="round" />
              {seg.label && (
                <text x={(s(a.x) + s(b.x)) / 2 + 8} y={(sy(a.y) + sy(b.y)) / 2 - 8} fontSize={15} className="fill-current text-foreground" fontStyle="italic">
                  {seg.label}
                </text>
              )}
            </g>
          );
        })}
        {spec.right_angles.map((ra, i) => {
          const v = P(ra.vertex);
          const a = P(ra.a);
          const b = P(ra.b);
          if (!v || !a || !b) return null;
          const unit = (p: { x: number; y: number }) => {
            const dx = p.x - v.x;
            const dy = p.y - v.y;
            const len = Math.hypot(dx, dy) || 1;
            return [dx / len, dy / len];
          };
          const [ux, uy] = unit(a);
          const [wx, wy] = unit(b);
          const k = 0.6;
          const p1 = [v.x + ux * k, v.y + uy * k];
          const p2 = [v.x + (ux + wx) * k, v.y + (uy + wy) * k];
          const p3 = [v.x + wx * k, v.y + wy * k];
          return (
            <polyline key={`ra${i}`} points={[p1, p2, p3].map(([x, y]) => `${s(x)},${sy(y)}`).join(" ")} fill="none" className="stroke-sun-500" strokeWidth={2} />
          );
        })}
        {spec.points.map((p) => (
          <g key={p.id}>
            <circle cx={s(p.x)} cy={sy(p.y)} r={4} className="fill-brand-900 dark:fill-brand-100" />
            {p.label && (
              <text x={s(p.x) + 8} y={sy(p.y) - 8} fontSize={16} fontWeight={600} className="fill-current text-foreground">
                {p.label}
              </text>
            )}
          </g>
        ))}
      </svg>
    </figure>
  );
}
