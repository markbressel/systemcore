import { useSyncExternalStore } from "react";
import { listDisplays, setColorFilter, setDisplayColor, setDisplayHardware } from "../lib/tauri";
import type { DisplayInfo } from "../types/telemetry";
import { getSettings, subscribeSettings, type ColorAdjust, type GameProfile } from "./settings";
import { telemetrySnapshot } from "./telemetry";

export const NEUTRAL: ColorAdjust = { brightness: 0, contrast: 0, gamma: 1, temperature: 6500, vibrance: null };

interface DisplayState {
  displays: DisplayInfo[] | null;
  /** Game profile applied right now (exe), or null for the desktop settings. */
  active: string | null;
  error: string | null;
  /** "Hold to compare": everything off for a moment, to see the original picture. */
  comparing: boolean;
}

let state: DisplayState = { displays: null, active: null, error: null, comparing: false };
const listeners = new Set<() => void>();
const set = (patch: Partial<DisplayState>) => {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
};
export const useDisplay = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );

/** Vibrance the driver had before SystemCore touched it: what "unchanged" (null) restores. */
const baseline = new Map<string, number>();
/** Profile being edited on the Display page: shown live, whatever runs in front. */
let preview: string | null = null;

const sameExe = (a: string, b: string) => a.toLowerCase().replace(/\.exe$/, "") === b.toLowerCase().replace(/\.exe$/, "");

function currentProfile(): GameProfile | null {
  const { display } = getSettings();
  if (preview) return display.profiles.find((p) => p.exe === preview) ?? null;
  const fg = telemetrySnapshot().system?.game.process;
  return display.autoProfiles && fg ? (display.profiles.find((p) => sameExe(p.exe, fg)) ?? null) : null;
}

export function colorFor(id: string, profile: GameProfile | null): ColorAdjust {
  const c = profile?.color ?? getSettings().display.monitors[id] ?? NEUTRAL;
  return { ...c, vibrance: c.vibrance ?? baseline.get(id) ?? null };
}

let lastFilter = JSON.stringify({ saturation: 1, vision: "none", strength: 1 });

/** Hold to compare: the original picture while held, the settings back on release. */
export function setComparing(on: boolean) {
  if (state.comparing === on) return;
  set({ comparing: on });
  void applyDisplays();
}

// The monitor's own backlight over DDC/CI takes tens of milliseconds per write: dragging a slider queued
// every step. One write in flight per display, then only the newest value.
const hwPending = new Map<string, { brightness: number | null; contrast: number | null }>();
const hwBusy = new Set<string>();
export async function setHardware(id: string, brightness: number | null, contrast: number | null) {
  const prev = hwPending.get(id);
  hwPending.set(id, { brightness: brightness ?? prev?.brightness ?? null, contrast: contrast ?? prev?.contrast ?? null });
  if (hwBusy.has(id)) return;
  hwBusy.add(id);
  try {
    for (let next = hwPending.get(id); next; next = hwPending.get(id)) {
      hwPending.delete(id);
      await setDisplayHardware(id, next.brightness, next.contrast).catch(() => {});
    }
  } finally {
    hwBusy.delete(id);
  }
}

// Sliders fire on every step: one write in flight, then only the newest state.
let writing = false;
let queued = false;
export async function applyDisplays() {
  if (writing) {
    queued = true;
    return;
  }
  writing = true;
  const profile = currentProfile();
  let error: string | null = null;
  for (const d of state.displays ?? []) {
    const color = state.comparing ? { ...NEUTRAL, vibrance: baseline.get(d.id) ?? null } : colorFor(d.id, profile);
    await setDisplayColor(d.id, color).catch((e) => (error = `${d.name}: ${String(e)}`));
  }
  // Saturation and color-vision correction: one matrix for every screen, written only when it changes.
  const { display } = getSettings();
  const filter = state.comparing
    ? { saturation: 1, vision: "none", strength: 0 }
    : { saturation: profile?.color.saturation ?? display.saturation, vision: display.vision.mode, strength: display.vision.strength };
  const key = JSON.stringify(filter);
  if (key !== lastFilter) {
    await setColorFilter(filter).then(
      () => (lastFilter = key),
      (e) => (error ??= String(e)),
    );
  }
  set({ active: profile?.exe ?? null, error });
  writing = false;
  if (queued) {
    queued = false;
    await applyDisplays();
  }
}

export function previewProfile(exe: string | null) {
  preview = exe;
  void applyDisplays();
}

export async function refreshDisplays() {
  const displays = await listDisplays().catch(() => [] as DisplayInfo[]);
  for (const d of displays) if (d.vibrance && !baseline.has(d.id)) baseline.set(d.id, d.vibrance.current);
  set({ displays });
  await applyDisplays();
}

/** Main window: restore the saved colors at start, follow setting changes, switch game profiles automatically. */
export function startDisplay() {
  let last = JSON.stringify(getSettings().display);
  const stop = subscribeSettings(() => {
    const next = JSON.stringify(getSettings().display);
    if (next !== last) {
      last = next;
      void applyDisplays();
    }
  });
  const timer = setInterval(() => {
    if ((currentProfile()?.exe ?? null) !== state.active) void applyDisplays();
  }, 1000);
  void refreshDisplays();
  return () => {
    stop();
    clearInterval(timer);
  };
}
