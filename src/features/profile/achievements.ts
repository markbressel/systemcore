// Profile achievements, worked out from what SystemCore already keeps on this PC (nothing extra is recorded).

export interface AchievementInput {
  createdAt: number | undefined;
  loginCount: number;
  hasPicture: boolean;
  hasBio: boolean;
  benchmarks: number;
  /** Game sessions SystemCore recorded, with their lengths in ms. */
  sessionLengths: number[];
  pro: boolean;
  now: number;
}

export interface Achievement {
  id: string;
  /** Lucide icon name, mapped in the page. */
  icon: "rocket" | "repeat" | "medal" | "palette" | "flame" | "trophy" | "gamepad" | "timer" | "calendar" | "crown";
  title: string;
  description: string;
  /** 0..goal */
  progress: number;
  goal: number;
}

const DAY = 86_400_000;
const HOUR = 3_600_000;

export function achievements(i: AchievementInput): Achievement[] {
  const days = i.createdAt ? Math.floor((i.now - i.createdAt) / DAY) : 0;
  const longest = Math.max(0, ...i.sessionLengths);
  const list: Achievement[] = [
    { id: "welcome", icon: "rocket", title: "Welcome aboard", description: "Create your SystemCore account", progress: 1, goal: 1 },
    { id: "regular", icon: "repeat", title: "Regular", description: "Sign in 10 times", progress: i.loginCount, goal: 10 },
    { id: "veteran", icon: "medal", title: "Veteran", description: "Sign in 100 times", progress: i.loginCount, goal: 100 },
    { id: "style", icon: "palette", title: "Make it yours", description: "Add a profile picture and a few words about you", progress: Number(i.hasPicture) + Number(i.hasBio), goal: 2 },
    { id: "bench", icon: "flame", title: "Benchmarker", description: "Run a benchmark", progress: i.benchmarks, goal: 1 },
    { id: "bench5", icon: "trophy", title: "Stress master", description: "Run 5 benchmarks", progress: i.benchmarks, goal: 5 },
    { id: "gamer", icon: "gamepad", title: "Game on", description: "Play a game with SystemCore watching", progress: i.sessionLengths.length, goal: 1 },
    { id: "marathon", icon: "timer", title: "Marathon", description: "Play one game for 3 hours in a row", progress: Math.min(longest, 3 * HOUR) / HOUR, goal: 3 },
    { id: "month", icon: "calendar", title: "One month in", description: "Use your account for 30 days", progress: days, goal: 30 },
    { id: "supporter", icon: "crown", title: "Supporter", description: "Get SystemCore Pro", progress: Number(i.pro), goal: 1 },
  ];
  return list.map((a) => ({ ...a, progress: Math.min(a.progress, a.goal) }));
}

export const unlocked = (a: Achievement) => a.progress >= a.goal;
