import { Activity, AppWindow, CircuitBoard, Fan, Flame, Gamepad2, Gauge, HardDrive, History, Info, Keyboard, LayoutDashboard, Lightbulb, List, Monitor, Network, Newspaper, PcCase, PackageCheck, Swords, Rocket, Settings, UserRound, Wrench, type LucideIcon } from "lucide-react";

export interface NavPage {
  id: PageId;
  label: string;
  icon: LucideIcon;
}

export type PageId = "overview" | "performance" | "history" | "processes" | "games" | "mypc" | "hardware" | "storage" | "network" | "lighting" | "peripherals" | "display" | "fans" | "speedtest" | "benchmark" | "startup" | "updater" | "loadout" | "news" | "settings" | "about" | "profile";

export const NAV_SECTIONS: { title: string; icon: LucideIcon; pages: NavPage[] }[] = [
  {
    title: "Monitoring",
    icon: Activity,
    pages: [
      { id: "overview", label: "Overview", icon: LayoutDashboard },
      { id: "performance", label: "Performance", icon: Activity },
      { id: "history", label: "History", icon: History },
      { id: "processes", label: "Processes", icon: List },
    ],
  },
  {
    title: "Hardware",
    icon: CircuitBoard,
    pages: [
      { id: "hardware", label: "Hardware", icon: CircuitBoard },
      { id: "storage", label: "Storage", icon: HardDrive },
      { id: "network", label: "Network", icon: Network },
      { id: "mypc", label: "My PC", icon: PcCase },
      { id: "lighting", label: "PC lighting", icon: Lightbulb },
      { id: "peripherals", label: "Peripherals", icon: Keyboard },
      { id: "display", label: "Display", icon: Monitor },
      { id: "fans", label: "Cooling", icon: Fan },
    ],
  },
  {
    title: "Tools",
    icon: Wrench,
    pages: [
      { id: "games", label: "Games", icon: Gamepad2 },
      { id: "speedtest", label: "Speed Test", icon: Gauge },
      { id: "benchmark", label: "Benchmark", icon: Flame },
      { id: "startup", label: "Startup Apps", icon: Rocket },
      { id: "updater", label: "Updater", icon: PackageCheck },
      { id: "loadout", label: "Loadout", icon: Swords },
    ],
  },
  {
    title: "App",
    icon: AppWindow,
    pages: [
      { id: "profile", label: "Profile", icon: UserRound },
      { id: "news", label: "News", icon: Newspaper },
      { id: "settings", label: "Settings", icon: Settings },
      { id: "about", label: "About", icon: Info },
    ],
  },
];

export const findPage = (id: PageId) => {
  for (const s of NAV_SECTIONS) {
    const page = s.pages.find((p) => p.id === id);
    if (page) return { section: s.title, page };
  }
  throw new Error(`Unknown page ${id}`);
};
