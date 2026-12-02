// Performance modes on the Games page: named bundles of the per-game Windows settings.
import type { GameTweaks } from "../../lib/tauri.ts";

export type ModeId = "standard" | "performance" | "maximum";

/** Fullscreen optimizations are left out on purpose: turning them off hides the overlay, so it stays a separate choice. */
type Preset = Pick<GameTweaks, "gpu" | "priority" | "powerPlan">;

export const MODES: { id: ModeId; label: string; hint: string; preset: Preset }[] = [
  {
    id: "standard",
    label: "Standard",
    hint: "Windows' defaults, nothing changed.",
    preset: { gpu: 0, priority: "normal", powerPlan: false },
  },
  {
    id: "performance",
    label: "Performance",
    hint: "Fast graphics card, above-normal CPU priority, High performance power plan.",
    preset: { gpu: 2, priority: "above_normal", powerPlan: true },
  },
  {
    id: "maximum",
    label: "Maximum",
    hint: "Like Performance, with high CPU priority.",
    preset: { gpu: 2, priority: "high", powerPlan: true },
  },
];

/** The mode the settings match, or "custom" when they were changed one by one. */
export function modeOf(t: GameTweaks): ModeId | "custom" {
  return MODES.find((m) => m.preset.gpu === t.gpu && m.preset.priority === t.priority && m.preset.powerPlan === t.powerPlan)?.id ?? "custom";
}

export function withMode(t: GameTweaks, id: ModeId): GameTweaks {
  return { ...t, ...MODES.find((m) => m.id === id)!.preset };
}

const fileName = (path: string) => path.split(/[\\/]/).pop()!.toLowerCase();

/**
 * The exe the settings apply to: the one the user picked, else one SystemCore has seen running
 * (a game session), else the scanner's best guess.
 */
export function pickExe(exes: string[], chosen: string | undefined, played: string[]): string | null {
  if (chosen && exes.includes(chosen)) return chosen;
  const seen = new Set(played.map((p) => p.toLowerCase()));
  return exes.find((e) => seen.has(fileName(e))) ?? exes[0] ?? null;
}

export const exeName = (path: string) => path.split(/[\\/]/).pop()!;
