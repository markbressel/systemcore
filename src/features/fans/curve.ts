// Five-point fan curves: the rules match validate() / interpolate() in src-tauri/src/platform/windows/fans.rs.

export interface Point {
  temp: number;
  percent: number;
}

export interface Limits {
  minTemp: number;
  maxTemp: number;
  minPercent: number;
  maxPercent: number;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** A quiet-when-cool, full-at-85 °C curve, fitted into the fan's ranges. */
export function defaultCurve(l: Limits): Point[] {
  const base: [number, number][] = [
    [30, 30],
    [50, 40],
    [65, 55],
    [75, 75],
    [85, 100],
  ];
  const curve = base.map(([temp, percent]) => ({ temp: clamp(temp, l.minTemp, l.maxTemp), percent: clamp(percent, l.minPercent, l.maxPercent) }));
  // Keep temperatures strictly rising even when the range squeezed them together.
  for (let i = 1; i < curve.length; i++) curve[i].temp = Math.max(curve[i].temp, curve[i - 1].temp + 1);
  return curve;
}

/** Point `i` moved to (temp, percent): stays between its neighbours (hotter than the one before, not slower). */
export function movePoint(curve: Point[], i: number, temp: number, percent: number, l: Limits): Point[] {
  const prev = curve[i - 1];
  const next = curve[i + 1];
  const t = clamp(Math.round(temp), prev ? prev.temp + 1 : l.minTemp, next ? next.temp - 1 : l.maxTemp);
  const p = clamp(Math.round(percent), prev ? prev.percent : l.minPercent, next ? next.percent : l.maxPercent);
  return curve.map((pt, k) => (k === i ? { temp: t, percent: p } : pt));
}

/** Speed on the curve at `t` °C: flat outside the points, straight lines between. */
export function speedAt(curve: Point[], t: number): number {
  if (t <= curve[0].temp) return curve[0].percent;
  for (let i = 1; i < curve.length; i++) {
    const a = curve[i - 1];
    const b = curve[i];
    if (t <= b.temp) return Math.round(a.percent + ((t - a.temp) / (b.temp - a.temp)) * (b.percent - a.percent));
  }
  return curve[curve.length - 1].percent;
}
