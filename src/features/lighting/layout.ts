// The user's own PC for the 3D lighting scene: case size and style, cooler, fans and a few parts.
// Pure data and positions (1 unit ≈ 1 cm; +z front, +y up, +x toward the motherboard; the case is 21 cm wide,
// standing on y = 0, centered on x and z). models.ts draws what this file places, and the self-check verifies
// that every combination fits inside the case without parts running into each other.

export type CaseSize = "itx" | "matx" | "mid" | "full";
export type CaseStyle = "classic" | "airflow" | "panoramic" | "open";
export type Mount = "front" | "top" | "rear" | "bottom" | "side";
export type FanSize = 120 | 140;

export interface PcLayout {
  size: CaseSize;
  case: CaseStyle;
  fanSize: FanSize;
  /** Liquid (pump on the CPU, radiator with fans) or an air tower with fans. */
  cooler: "aio" | "air";
  radiator: Mount;
  /** Fans on the radiator: 1–3 (120/240/360 mm, or 140/280/420 mm). */
  radiatorFans: number;
  /** Fans on the air tower. */
  towerFans: number;
  /** Case fans per mount (the radiator's mount has none of its own). */
  fans: Record<Mount, number>;
  gpuMount: "horizontal" | "vertical";
  /** Lit memory modules. */
  ramSticks: number;
  strip: boolean;
}

type Vec3 = [number, number, number];
/** [max with 120 mm fans, max with 140 mm fans] per mount. */
type Fits = Record<Mount, [number, number]>;

/** What each case size is: height, depth, motherboard (height × depth), PSU shroud height (0: none), fan room. */
export const SIZES: Record<CaseSize, { label: string; hint: string; h: number; d: number; board: [number, number]; shroud: number; fits: Fits }> = {
  itx: {
    label: "Small (ITX)",
    hint: "Compact case for a Mini-ITX board.",
    h: 34,
    d: 36,
    board: [17, 17],
    shroud: 0,
    fits: { front: [2, 2], top: [2, 1], rear: [1, 1], bottom: [0, 0], side: [1, 1] },
  },
  matx: {
    label: "Mini tower (mATX)",
    hint: "Smaller tower for a Micro-ATX board.",
    h: 40,
    d: 42,
    board: [24.4, 24.4],
    shroud: 7,
    fits: { front: [3, 2], top: [2, 2], rear: [1, 1], bottom: [2, 2], side: [1, 1] },
  },
  mid: {
    label: "Mid tower (ATX)",
    hint: "The most common size, for ATX boards.",
    h: 46,
    d: 45,
    board: [30.5, 24.4],
    shroud: 9,
    fits: { front: [3, 3], top: [3, 2], rear: [1, 1], bottom: [3, 2], side: [3, 3] },
  },
  full: {
    label: "Full tower (E-ATX)",
    hint: "Tall, deep case with room for more fans.",
    h: 55,
    d: 52,
    board: [30.5, 27.7],
    shroud: 10,
    fits: { front: [4, 3], top: [3, 3], rear: [1, 1], bottom: [3, 3], side: [4, 3] },
  },
};
export const CASE_SIZES = Object.keys(SIZES) as CaseSize[];

/** What each case style offers. */
export const CASES: Record<CaseStyle, { label: string; hint: string; fans: Mount[]; radiator: Mount[]; panel: boolean }> = {
  classic: { label: "Glass front", hint: "Glass side and glass front panel.", fans: ["front", "top", "rear", "bottom"], radiator: ["front", "top", "rear"], panel: true },
  airflow: { label: "Mesh front", hint: "Airflow case: glass side, perforated front.", fans: ["front", "top", "rear", "bottom"], radiator: ["front", "top", "rear"], panel: true },
  panoramic: { label: "Panoramic", hint: "Dual chamber: corner glass, fans on the bottom and side.", fans: ["top", "rear", "bottom", "side"], radiator: ["top", "side", "bottom", "rear"], panel: true },
  open: { label: "Open frame", hint: "No panels: everything in plain view.", fans: ["front", "top", "rear", "bottom"], radiator: ["front", "top", "rear"], panel: false },
};
export const CASE_STYLES = Object.keys(CASES) as CaseStyle[];
export const MOUNTS: Mount[] = ["front", "top", "rear", "bottom", "side"];

/** Fans that fit on a mount, by case size and fan size. */
export function maxFans(mount: Mount, fanSize: FanSize, size: CaseSize = "mid"): number {
  return SIZES[size].fits[mount][fanSize === 140 ? 1 : 0];
}

/** Mounts this case offers that have room for at least one fan. */
export function mountsOf(l: Pick<PcLayout, "size" | "case" | "fanSize">, kind: "fans" | "radiator"): Mount[] {
  return CASES[l.case][kind].filter((m) => maxFans(m, l.fanSize, l.size) > 0);
}

/** The scene SystemCore always drew: mid tower with glass, 360 AIO in front, two top and one rear exhaust. */
export const DEFAULT_LAYOUT: PcLayout = {
  size: "mid",
  case: "classic",
  fanSize: 120,
  cooler: "aio",
  radiator: "front",
  radiatorFans: 3,
  towerFans: 1,
  fans: { front: 0, top: 2, rear: 1, bottom: 0, side: 0 },
  gpuMount: "horizontal",
  ramSticks: 2,
  strip: true,
};

const clamp = (v: unknown, lo: number, hi: number, fallback: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(hi, Math.max(lo, Math.round(v))) : fallback);
const oneOf = <T extends string | number>(v: unknown, list: readonly T[], fallback: T): T => (list.includes(v as T) ? (v as T) : fallback);

/** A layout from storage (possibly old, from another version, or hand-edited), made valid. */
export function normalizeLayout(raw: unknown): PcLayout {
  const r = (raw ?? {}) as Partial<PcLayout>;
  const d = DEFAULT_LAYOUT;
  const size = oneOf(r.size, CASE_SIZES, d.size);
  const style = oneOf(r.case, CASE_STYLES, d.case);
  const fanSize = oneOf(r.fanSize, [120, 140] as const, d.fanSize);
  const base = { size, case: style, fanSize };
  const cooler = oneOf(r.cooler, ["aio", "air"] as const, d.cooler);
  const rads = mountsOf(base, "radiator");
  const radiator = oneOf(r.radiator, rads, rads[0]);
  const fanMounts = mountsOf(base, "fans");
  const fans = Object.fromEntries(MOUNTS.map((m) => [m, fanMounts.includes(m) ? clamp(r.fans?.[m], 0, maxFans(m, fanSize, size), Math.min(d.fans[m], maxFans(m, fanSize, size))) : 0])) as Record<Mount, number>;
  // The radiator's mount holds no separate case fans.
  if (cooler === "aio") fans[radiator] = 0;
  const radMax = Math.min(3, maxFans(radiator, fanSize, size));
  return {
    ...base,
    cooler,
    radiator,
    radiatorFans: clamp(r.radiatorFans, 1, radMax, Math.min(d.radiatorFans, radMax)),
    towerFans: clamp(r.towerFans, 1, 2, d.towerFans),
    fans,
    gpuMount: oneOf(r.gpuMount, ["horizontal", "vertical"] as const, d.gpuMount),
    ramSticks: oneOf(r.ramSticks, [2, 4] as const, 2),
    strip: typeof r.strip === "boolean" ? r.strip : d.strip,
  };
}

/** Apply a change and keep the layout valid (e.g. moving the radiator to the rear makes it a 120 mm one). */
export function changeLayout(l: PcLayout, patch: Partial<PcLayout>): PcLayout {
  return normalizeLayout({ ...l, ...patch, fans: { ...l.fans, ...patch.fans } });
}

/**
 * Where everything sits in this case. The mid tower is the reference: parts near the top/back move with the
 * top and back wall (`y`, `z`), parts near the front with the front wall (`zf`).
 */
export function geometry(l: Pick<PcLayout, "size">) {
  const s = SIZES[l.size];
  const { h, d } = s;
  const [boardH, boardD] = s.board;
  const y = (v: number) => v + h - 46;
  const z = (v: number) => v - d / 2 + 22.5;
  const zf = (v: number) => v + d / 2 - 22.5;
  const boardTop = y(41.75);
  const boardBottom = boardTop - boardH;
  const boardRear = -d / 2 + 0.8;
  // An ITX board's only slot is at its bottom edge, so the card hangs below the board.
  const gpuY = l.size === "itx" ? boardBottom - 1.5 : y(21);
  return {
    h,
    d,
    y,
    z,
    zf,
    board: { top: boardTop, bottom: boardBottom, rear: boardRear, front: boardRear + boardD, h: boardH, d: boardD },
    shroud: s.shroud,
    gpuY,
    /** Graphics card length: shorter in small cases. */
    gpuLen: Math.min(28, d - 16),
    ramY: l.size === "itx" ? boardTop - 8 : y(32),
  };
}

/** Fan centers for `n` fans on a mount (case fans and radiator fans use the same slots). */
export function fanSlots(mount: Mount, n: number, fanSize: FanSize = 120, style: CaseStyle = "classic", size: CaseSize = "mid"): Vec3[] {
  const g = geometry({ size });
  // Fan sizes are in mm, the scene in cm.
  const cm = fanSize / 10;
  const r = cm / 2;
  const step = cm + 0.3;
  const front = g.d / 2;
  const rear = -g.d / 2;
  const count = Math.min(n, maxFans(mount, fanSize, size));
  const at = (f: (i: number) => Vec3) => Array.from({ length: count }, (_, i) => f(i));
  switch (mount) {
    case "front":
      return at((i) => [0, g.h - 0.9 - r - i * step, front - 2.1]);
    case "top":
      return at((i) => [-1, g.h - (fanSize === 140 ? 2.1 : 1.9), rear + 3.5 + r + i * step]);
    case "rear":
      return at(() => [-1, g.h - 2.9 - r, rear + 1.8]);
    case "bottom":
      // On the PSU shroud blowing up at the graphics card; on the floor of a panoramic case (no shroud).
      return style === "panoramic" || !g.shroud
        ? at((i) => [-1, 2, front - 2.5 - r - i * step])
        : at((i) => [-1, g.shroud + 1.9, front - 9 - r - i * (fanSize === 140 ? step : 12)]);
    case "side":
      // A column in front of the motherboard, blowing in from the side (dual-chamber cases).
      return at((i) => [8.6, g.h - 1.9 - r - i * step, front - 1.5 - r]);
  }
}

/** Axis-aligned box of a fan on a mount (center, half sizes), for fit checks. */
export function fanBox(mount: Mount, at: Vec3, fanSize: FanSize): { c: Vec3; half: Vec3 } {
  const r = fanSize / 20;
  const t = fanSize / 100; // frame depth is 20 % of the size: half of it
  const half: Vec3 = mount === "top" || mount === "bottom" ? [r, t, r] : mount === "side" ? [t, r, r] : [r, r, t];
  return { c: at, half };
}
