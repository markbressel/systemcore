// Geometry of the half-circle menu: the core sits on the sidebar's left edge, angles run from -90° (top) to 90°
// (bottom), in the SVG's viewBox units.

export const VIEW_W = 300;
export const VIEW_H = 600;
const CY = VIEW_H / 2;
/** Gap between neighbouring slices (degrees). */
const GAP = 1.5;

const rad = (deg: number) => (deg * Math.PI) / 180;

export function polar(r: number, deg: number): [number, number] {
  return [r * Math.cos(rad(deg)), CY + r * Math.sin(rad(deg))];
}

const pt = ([x, y]: [number, number]) => `${x.toFixed(2)} ${y.toFixed(2)}`;

/** Ring slice between radii r0..r1 and angles a0..a1 (degrees). */
export function slice(r0: number, r1: number, a0: number, a1: number): string {
  const large = a1 - a0 > 180 ? 1 : 0;
  return `M${pt(polar(r1, a0))} A${r1} ${r1} 0 ${large} 1 ${pt(polar(r1, a1))} L${pt(polar(r0, a1))} A${r0} ${r0} 0 ${large} 0 ${pt(polar(r0, a0))} Z`;
}

/** `n` equal slices across the half circle: [start, end, middle] angles, with a small gap between them. */
export function spread(n: number): [number, number, number][] {
  const step = 180 / n;
  return Array.from({ length: n }, (_, i) => {
    const a0 = -90 + i * step;
    return [a0 + GAP / 2, a0 + step - GAP / 2, a0 + step / 2];
  });
}
