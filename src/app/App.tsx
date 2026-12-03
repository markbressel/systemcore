import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { IgnitionSplash } from "../features/splash/IgnitionSplash";
import { LoginScreen, type User } from "../features/auth/LoginScreen";
import { ProfilePage } from "../features/profile/ProfilePage";
import { startLicense } from "../stores/license";
import { getAccount, signOut } from "../stores/accounts";
import { findPage } from "../components/layout/navigation";
import { AppShell } from "../components/layout/AppShell";
import { LoadingState, PageErrorBoundary } from "../components/feedback/States";
import type { PageId } from "../components/layout/navigation";
import { BenchmarkPage } from "../features/benchmark/BenchmarkPage";
import { NewsPage } from "../features/news/NewsPage";
import { AboutPage } from "../features/about/AboutPage";
import { UpdaterPage } from "../features/updater/UpdaterPage";
import { LoadoutPage } from "../features/loadout/LoadoutPage";
import { GamesPage } from "../features/games/GamesPage";
import { DisplayPage } from "../features/display/DisplayPage";
import { FansPage } from "../features/fans/FansPage";
import { HardwarePage } from "../features/hardware/HardwarePage";
import { HistoryPage } from "../features/history/HistoryPage";
import { NetworkPage } from "../features/network/NetworkPage";
import { OverviewPage } from "../features/overview/OverviewPage";
import { PerformancePage, type PerfTab } from "../features/performance/PerformancePage";
import { ProcessesPage } from "../features/processes/ProcessesPage";
import { SettingsPage } from "../features/settings/SettingsPage";
import { SpeedTestPage } from "../features/speedtest/SpeedTestPage";
import { StartupPage } from "../features/startup/StartupPage";
import { StoragePage } from "../features/storage/StoragePage";
import { startDisplay } from "../stores/display";
import { startJournal } from "../stores/journal";
import { startLighting } from "../stores/lighting";
import { startAppearance, startAppSettings } from "../stores/settings";
import { startTelemetry } from "../stores/telemetry";
import { startUpdateChecks } from "../stores/update";

// three.js is large: load the 3D lighting page only when it is opened.
const LightingPage = lazy(() => import("../features/lighting/LightingPage").then((m) => ({ default: m.LightingPage })));
const MyPcPage = lazy(() => import("../features/lighting/MyPcPage").then((m) => ({ default: m.MyPcPage })));

export function App() {
  const [page, setPage] = useState<PageId>("overview");
  // Pages visited before this one, for the Back button.
  const [history, setHistory] = useState<PageId[]>([]);
  const [perfTab, setPerfTab] = useState<PerfTab>("cpu");
  const [starting, setStarting] = useState(true);
  const finishStart = useCallback(() => setStarting(false), []);
  // Asked on every start, after the splash; nothing else is shown until then.
  const [user, setUser] = useState<User | null>(null);

  useEffect(startTelemetry, []);
  useEffect(startUpdateChecks, []);
  useEffect(startAppSettings, []);
  useEffect(startAppearance, []);
  useEffect(startJournal, []);
  useEffect(startLighting, []);
  useEffect(startDisplay, []);
  useEffect(startLicense, []);

  const navigate = (p: PageId) => {
    if (p === page) return;
    setHistory([...history, page].slice(-50));
    setPage(p);
  };
  const back = history.length
    ? () => {
        setPage(history[history.length - 1]);
        setHistory(history.slice(0, -1));
      }
    : null;

  // Signed in: start on the account's chosen page (if it still exists).
  const enter = (u: User) => {
    setUser(u);
    const start = (u.name ? getAccount()?.startPage : undefined) as PageId | undefined;
    try {
      if (start) setPage((findPage(start), start));
    } catch {
      // a page that no longer exists: stay on the Overview
    }
  };

  // Back to the sign-in screen; the next user starts on the Overview.
  const logout = () => {
    signOut();
    setUser(null);
    setPage("overview");
    setHistory([]);
  };

  const openPerformance = (tab: PerfTab) => {
    setPerfTab(tab);
    navigate("performance");
  };

  return (
    <>
    {starting && <IgnitionSplash onDone={finishStart} />}
    {!user ? <LoginScreen onEnter={enter} /> : (
    <AppShell page={page} onNavigate={navigate} onBack={back} user={user} onLogout={logout}>
      {/* key: a fresh boundary per page, so leaving a broken page clears the error. */}
      <PageErrorBoundary key={page}>
      {page === "overview" && <OverviewPage onNavigate={navigate} onOpenPerformance={openPerformance} />}
      {page === "performance" && <PerformancePage tab={perfTab} onTab={setPerfTab} />}
      {page === "history" && <HistoryPage />}
      {page === "processes" && <ProcessesPage />}
      {page === "hardware" && <HardwarePage />}
      {page === "storage" && <StoragePage />}
      {page === "network" && <NetworkPage />}
      {page === "display" && <DisplayPage />}
      {page === "fans" && <FansPage />}
      {(page === "lighting" || page === "peripherals") && <Suspense fallback={<LoadingState />}><LightingPage scope={page === "lighting" ? "pc" : "peripherals"} onNavigate={navigate} /></Suspense>}
      {page === "mypc" && <Suspense fallback={<LoadingState />}><MyPcPage onNavigate={navigate} /></Suspense>}
      {page === "speedtest" && <SpeedTestPage />}
      {page === "benchmark" && <BenchmarkPage />}
      {page === "news" && <NewsPage />}
      {page === "about" && <AboutPage />}
      {page === "updater" && <UpdaterPage />}
      {page === "games" && <GamesPage onNavigate={navigate} />}
      {page === "loadout" && <LoadoutPage />}
      {page === "startup" && <StartupPage />}
      {page === "settings" && <SettingsPage />}
      {page === "profile" && <ProfilePage user={user} onLogout={logout} onNavigate={navigate} />}
      </PageErrorBoundary>
    </AppShell>
    )}
    </>
  );
}
