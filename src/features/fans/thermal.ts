// Cooling map colors: cold blue -> green -> yellow -> orange -> hot red.

const STOPS: [number, [number, number, number]][] = [
  [25, [43, 123, 255]],
  [40, [24, 198, 198]],
  [55, [58, 209, 107]],
  [65, [242, 208, 43]],
  [75, [255, 138, 31]],
  [85, [255, 59, 48]],
];

export const SCALE_MIN = STOPS[0][0];
export const SCALE_MAX = STOPS[STOPS.length - 1][0];

const hex = (c: number[]) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;

/** Color of a temperature in °C on the map's scale (clamped at both ends). */
export function tempColor(t: number): string {
  if (t <= STOPS[0][0]) return hex(STOPS[0][1]);
  for (let i = 1; i < STOPS.length; i++) {
    const [t1, c1] = STOPS[i];
    if (t <= t1) {
      const [t0, c0] = STOPS[i - 1];
      const k = (t - t0) / (t1 - t0);
      return hex(c0.map((v, j) => v + k * (c1[j] - v)));
    }
  }
  return hex(STOPS[STOPS.length - 1][1]);
}

/** CSS gradient of the whole scale, for the legend. */
export const SCALE_GRADIENT = `linear-gradient(90deg, ${STOPS.map(([t, c]) => `${hex(c)} ${((t - SCALE_MIN) / (SCALE_MAX - SCALE_MIN)) * 100}%`).join(", ")})`;

/** Change over the window: newest minus the oldest sample at least `windowMs` old (or the oldest there is). */
export function trend(samples: { at: number; t: number }[], windowMs: number): number | null {
  if (samples.length < 2) return null;
  const last = samples[samples.length - 1];
  const base = [...samples].reverse().find((s) => last.at - s.at >= windowMs) ?? samples[0];
  return base === last ? null : last.t - base.t;
}
