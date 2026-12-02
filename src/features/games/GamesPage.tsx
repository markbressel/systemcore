import { BarChart3, FolderOpen, Gamepad2, Gauge, HardDrive, Library, MonitorCog, Palette, Play, RefreshCw, Rocket, Search, ShieldAlert, Sparkles, Zap } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { EmptyState, ErrorState, LoadingState } from "../../components/feedback/States";
import { PageContainer } from "../../components/layout/PageContainer";
import type { PageId } from "../../components/layout/navigation";
import { formatBytes } from "../../lib/format";
import { t } from "../../lib/i18n";
import { getGameTweaks, isElevated, launchGame, listGames, openGameFolder, restartAsAdmin, setGameTweaks, type Game, type GameTweaks } from "../../lib/tauri";
import { useJournal } from "../../stores/journal";
import { useSettings } from "../../stores/settings";
import type { GameSession } from "../../types/telemetry";
import { SettingRow, Switch } from "../settings/SettingsPage";
import { exeName, MODES, modeOf, pickExe, withMode, type ModeId } from "./modes";

const STORES = { steam: "Steam", epic: "Epic Games", gog: "GOG" } as const;
type StoreFilter = "all" | Game["store"];
type Sort = "name" | "played" | "size";

// Which exe the user picked per game, when the guess was wrong. Per-viewer convenience: losing it only resets the guess.
const EXE_KEY = "systemcore.gameExe";
function loadChoices(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(EXE_KEY) ?? "{}");
  } catch {
    return {};
  }
}

const ICONS: Record<ModeId, typeof Gauge> = { standard: Gauge, performance: Zap, maximum: Rocket };
const sameExe = (a: string, b: string) => a.toLowerCase().replace(/\.exe$/, "") === b.toLowerCase().replace(/\.exe$/, "");

function minutes(ms: number) {
  const m = Math.round(ms / 60_000);
  return m < 60 ? t("{m} min", { m }) : t("{h} h {m} min", { h: Math.floor(m / 60), m: String(m % 60).padStart(2, "0") });
}

/** Steam games get their store header image; the others a monogram tile in a color made from the name. */
function Cover({ game, large }: { game: Game; large?: boolean }) {
  const [failed, setFailed] = useState(false);
  if (game.steamAppId && !failed) {
    return <img className={`game-cover${large ? " game-cover--large" : ""}`} src={`https://cdn.cloudflare.steamstatic.com/steam/apps/${game.steamAppId}/header.jpg`} alt="" loading="lazy" onError={() => setFailed(true)} />;
  }
  const hue = [...game.name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  const initials = game.name.split(/\s+/).filter((w) => /^[\p{L}\p{N}]/u.test(w)).slice(0, 2).map((w) => w[0].toUpperCase()).join("");
  return (
    // Color derived from the name, so it is inline.
    <div className={`game-cover game-cover--mono${large ? " game-cover--large" : ""}`} style={{ ["--hue" as string]: hue }} aria-hidden="true">
      {initials || "?"}
    </div>
  );
}

function ModeChip({ tweaks }: { tweaks: GameTweaks | undefined }) {
  if (!tweaks) return null;
  const mode = modeOf(tweaks);
  if (mode === "standard") return null;
  const Icon = mode === "custom" ? Sparkles : ICONS[mode];
  return (
    <span className={`game-chip game-chip--${mode}`}>
      <Icon aria-hidden="true" /> {t(mode === "custom" ? "Custom" : MODES.find((m) => m.id === mode)!.label)}
    </span>
  );
}

function Details({
  game,
  exe,
  tweaks,
  sessions,
  elevated,
  hasColors,
  onExe,
  onChange,
  onNavigate,
}: {
  game: Game;
  exe: string | null;
  tweaks: GameTweaks | undefined;
  sessions: GameSession[];
  elevated: boolean | null;
  hasColors: boolean;
  onExe: (exe: string) => void;
  onChange: (next: GameTweaks) => Promise<void>;
  onNavigate: (p: PageId) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => setError(null), [game.id]);
  const run = async (f: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await f();
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };
  const change = (patch: Partial<GameTweaks>) => tweaks && run(() => onChange({ ...tweaks, ...patch }));
  const mode = tweaks ? modeOf(tweaks) : null;
  const last = sessions[0];
  const playMs = sessions.reduce((sum, s) => sum + (s.endedAt - s.startedAt), 0);
  const bestLow = Math.max(...sessions.map((s) => s.low1Fps ?? 0));

  return (
    <aside className="panel game-details" aria-label={game.name}>
      <Cover game={game} large />
      <div className="game-details__head">
        <div>
          <h2 className="game-details__name">{game.name}</h2>
          <div className="game-details__meta">
            <span className={`game-store game-store--${game.store}`}>{STORES[game.store]}</span>
            {game.sizeBytes != null && <span>{formatBytes(game.sizeBytes, 1)}</span>}
            {game.updatedAt != null && <span>{t("Updated {date}", { date: new Date(game.updatedAt * 1000).toLocaleDateString() })}</span>}
          </div>
        </div>
        <div className="game-details__actions">
          <button type="button" className="button button--primary" onClick={() => void run(() => launchGame(game.id))}>
            <Play className="button__icon" aria-hidden="true" /> {t("Play")}
          </button>
          <button type="button" className="button button--ghost" onClick={() => void run(() => openGameFolder(game.id))} title={game.installDir}>
            <FolderOpen className="button__icon" aria-hidden="true" /> {t("Folder")}
          </button>
        </div>
      </div>

      {error && <p className="notice notice--danger" role="alert">{t(error)}</p>}

      {!exe ? (
        <p className="page__note">{t("No program file was found in this game's folder, so its settings cannot be changed.")}</p>
      ) : (
        <>
          <section className="game-details__section">
            <h3 className="game-details__title">
              <Gauge aria-hidden="true" /> {t("Performance mode")}
            </h3>
            <div className="game-modes" role="radiogroup" aria-label={t("Performance mode")}>
              {MODES.map((m) => {
                const Icon = ICONS[m.id];
                return (
                  <button
                    key={m.id}
                    type="button"
                    role="radio"
                    aria-checked={mode === m.id}
                    disabled={!tweaks || busy}
                    className={`game-mode game-mode--${m.id}${mode === m.id ? " game-mode--active" : ""}`}
                    onClick={() => tweaks && void run(() => onChange(withMode(tweaks, m.id)))}
                  >
                    <Icon className="game-mode__icon" aria-hidden="true" />
                    <span className="game-mode__name">{t(m.label)}</span>
                    <span className="game-mode__hint">{t(m.hint)}</span>
                  </button>
                );
              })}
            </div>
            {mode === "custom" && <p className="page__note">{t("Custom: the settings below were changed one by one. Pick a mode to replace them.")}</p>}
            <p className="page__note">{t("Windows applies these every time the game starts, even when SystemCore is closed (the power plan needs SystemCore running). Restart the game if it is running.")}</p>
          </section>

          <section className="game-details__section">
            <h3 className="game-details__title">
              <MonitorCog aria-hidden="true" /> {t("Advanced settings")}
            </h3>
            <SettingRow
              title="Graphics card"
              hint="Which GPU runs the game. Matters on PCs with two (laptops, or a processor with built-in graphics)."
              control={
                <select className="input" value={tweaks?.gpu ?? 0} disabled={!tweaks || busy} onChange={(e) => change({ gpu: Number(e.target.value) as GameTweaks["gpu"] })} aria-label={t("Graphics card")}>
                  <option value={0}>{t("Let Windows decide")}</option>
                  <option value={1}>{t("Power saving")}</option>
                  <option value={2}>{t("High performance")}</option>
                </select>
              }
            />
            <SettingRow
              title="CPU priority"
              hint={elevated === false ? "Needs SystemCore running as administrator." : "Windows gives the game this priority at every start. It applies to every program with this file name."}
              control={
                <select className="input" value={tweaks?.priority ?? "normal"} disabled={!tweaks || busy || elevated === false} onChange={(e) => change({ priority: e.target.value as GameTweaks["priority"] })} aria-label={t("CPU priority")}>
                  <option value="normal">{t("Normal")}</option>
                  <option value="above_normal">{t("Above normal")}</option>
                  <option value="high">{t("High")}</option>
                </select>
              }
            />
            {elevated === false && (
              <div className="notice notice--info game-details__admin" role="status">
                <ShieldAlert aria-hidden="true" />
                <span>{t("Changing the CPU priority needs administrator rights.")}</span>
                <button type="button" className="button button--secondary" onClick={() => void restartAsAdmin()}>
                  {t("Restart as administrator")}
                </button>
              </div>
            )}
            <SettingRow
              title="High performance power plan while playing"
              hint="SystemCore switches to it while this game is in front and switches back after."
              control={<Switch label="High performance power plan while playing" checked={!!tweaks?.powerPlan} disabled={!tweaks || busy} onChange={(v) => change({ powerPlan: v })} />}
            />
            <SettingRow
              title="Turn off fullscreen optimizations"
              hint="Can lower input lag in a few older games, but the SystemCore overlay and Windows notifications no longer show over the game."
              control={<Switch label="Turn off fullscreen optimizations" checked={!!tweaks?.fsoDisabled} disabled={!tweaks || busy} onChange={(v) => change({ fsoDisabled: v })} />}
            />
            <SettingRow
              title="Program file"
              hint="The game's own .exe the settings belong to. Change it if the game runs under another name."
              control={
                <select className="input game-details__exe" value={exe} disabled={busy} onChange={(e) => onExe(e.target.value)} aria-label={t("Program file")} title={exe}>
                  {game.exes.map((x) => (
                    <option key={x} value={x}>
                      {exeName(x)}
                    </option>
                  ))}
                </select>
              }
            />
          </section>
        </>
      )}

      <section className="game-details__section">
        <h3 className="game-details__title">
          <BarChart3 aria-hidden="true" /> {t("Your sessions")}
        </h3>
        {sessions.length === 0 ? (
          <p className="page__note">{t("No sessions recorded yet. Play it in fullscreen for 2+ minutes and its FPS and temperatures appear here.")}</p>
        ) : (
          <dl className="game-stats">
            <div>
              <dt>{t("Sessions")}</dt>
              <dd>{sessions.length}</dd>
            </div>
            <div>
              <dt>{t("Time played")}</dt>
              <dd>{minutes(playMs)}</dd>
            </div>
            <div>
              <dt>{t("Last played")}</dt>
              <dd>{new Date(last.endedAt).toLocaleDateString()}</dd>
            </div>
            <div>
              <dt>{t("Last average FPS")}</dt>
              <dd>{last.avgFps != null ? last.avgFps.toFixed(0) : "—"}</dd>
            </div>
            <div>
              <dt>{t("Best 1% low")}</dt>
              <dd>{bestLow > 0 ? bestLow.toFixed(0) : "—"}</dd>
            </div>
            <div>
              <dt>{t("Hottest CPU / GPU")}</dt>
              <dd>
                {Math.round(Math.max(...sessions.map((s) => s.cpuMaxTempC ?? 0))) || "—"} / {Math.round(Math.max(...sessions.map((s) => s.gpuMaxTempC ?? 0))) || "—"} °C
              </dd>
            </div>
          </dl>
        )}
      </section>

      <section className="game-details__section game-details__links">
        <button type="button" className="button button--secondary" onClick={() => onNavigate("display")}>
          <Palette className="button__icon" aria-hidden="true" /> {hasColors ? t("Edit its color profile") : t("Set colors for this game")}
        </button>
        <button type="button" className="button button--ghost" onClick={() => onNavigate("history")}>
          <BarChart3 className="button__icon" aria-hidden="true" /> {t("FPS history")}
        </button>
      </section>
    </aside>
  );
}

export function GamesPage({ onNavigate }: { onNavigate: (p: PageId) => void }) {
  const settings = useSettings();
  const { sessions } = useJournal();
  const [games, setGames] = useState<Game[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [store, setStore] = useState<StoreFilter>("all");
  const [sort, setSort] = useState<Sort>("name");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [choices, setChoices] = useState(loadChoices);
  const [tweaks, setTweaks] = useState<Record<string, GameTweaks>>({});
  const [elevated, setElevated] = useState<boolean | null>(null);

  const played = useMemo(() => [...new Set(sessions.map((s) => s.process))], [sessions]);
  const exeOf = (g: Game) => pickExe(g.exes, choices[g.id], played);
  const sessionsOf = (g: Game) => sessions.filter((s) => g.exes.some((e) => sameExe(exeName(e), s.process))).sort((a, b) => b.endedAt - a.endedAt);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      setGames(await listGames());
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    void load();
    void isElevated().then(setElevated).catch(() => {});
  }, []);

  // Each card shows its mode: read the settings of every game's exe (registry reads, cheap).
  useEffect(() => {
    if (!games) return;
    let alive = true;
    const exes = [...new Set(games.map(exeOf).filter((x): x is string => !!x))];
    void Promise.all(exes.map((x) => getGameTweaks(x).then((v) => [x, v] as const).catch(() => null))).then((list) => {
      if (alive) setTweaks(Object.fromEntries(list.filter((x) => x != null)));
    });
    return () => {
      alive = false;
    };
  }, [games, choices, played]); // exeOf reads choices and played

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    const lastPlayed = (g: Game) => sessionsOf(g)[0]?.endedAt ?? 0;
    const list = (games ?? []).filter((g) => (store === "all" || g.store === store) && (!q || g.name.toLowerCase().includes(q)));
    if (sort === "size") list.sort((a, b) => (b.sizeBytes ?? 0) - (a.sizeBytes ?? 0));
    if (sort === "played") list.sort((a, b) => lastPlayed(b) - lastPlayed(a));
    return list;
  }, [games, query, store, sort, sessions]); // sessionsOf reads sessions

  const selected = shown.find((g) => g.id === selectedId) ?? shown[0] ?? null;
  const counts = (s: StoreFilter) => (games ?? []).filter((g) => s === "all" || g.store === s).length;
  const totalSize = (games ?? []).reduce((sum, g) => sum + (g.sizeBytes ?? 0), 0);
  const boosted = (games ?? []).filter((g) => {
    const x = exeOf(g);
    const m = x && tweaks[x] ? modeOf(tweaks[x]) : "standard";
    return m !== "standard";
  }).length;

  const pick = (g: Game, exe: string) => {
    const next = { ...choices, [g.id]: exe };
    setChoices(next);
    try {
      localStorage.setItem(EXE_KEY, JSON.stringify(next));
    } catch {
      // Storage unavailable: the choice lasts until the page is left.
    }
  };
  const change = async (exe: string, next: GameTweaks) => {
    try {
      await setGameTweaks(exe, next);
    } finally {
      // Show what Windows really has now, also after a partial failure.
      const now = await getGameTweaks(exe).catch(() => null);
      if (now) setTweaks((all) => ({ ...all, [exe]: now }));
    }
  };

  return (
    <PageContainer
      title={t("Games")}
      subtitle={t("Every game installed from Steam, Epic Games and GOG. Pick a performance mode per game; Windows uses it whenever the game starts.")}
      actions={
        <button type="button" className="button button--secondary" disabled={loading} onClick={() => void load()}>
          <RefreshCw className={`button__icon${loading ? " u-spin" : ""}`} aria-hidden="true" /> {loading ? t("Searching…") : t("Search again")}
        </button>
      }
    >
      {error && <ErrorState message={t(error)} />}
      {games == null ? (
        !error && <LoadingState label={t("Looking through your game libraries…")} />
      ) : games.length === 0 ? (
        <EmptyState icon={Gamepad2}>{t("No games found. SystemCore looks in the Steam, Epic Games and GOG Galaxy libraries on this PC.")}</EmptyState>
      ) : (
        <>
          <section className="games-summary">
            <div className="games-summary__stat">
              <Library aria-hidden="true" />
              <strong>{games.length}</strong> {t("games")}
            </div>
            <div className="games-summary__stat">
              <HardDrive aria-hidden="true" />
              <strong>{formatBytes(totalSize, 0)}</strong> {t("on disk")}
            </div>
            <div className="games-summary__stat">
              <Zap aria-hidden="true" />
              <strong>{boosted}</strong> {t("with a performance mode")}
            </div>
          </section>

          <div className="games-toolbar">
            <label className="games-search">
              <Search aria-hidden="true" />
              <input className="input" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("Search games")} aria-label={t("Search games")} />
            </label>
            <div className="tabs" role="tablist" aria-label={t("Store")}>
              {(["all", "steam", "epic", "gog"] as const)
                .filter((s) => s === "all" || counts(s) > 0)
                .map((s) => (
                  <button key={s} type="button" role="tab" aria-selected={store === s} className={`tabs__tab${store === s ? " tabs__tab--active" : ""}`} onClick={() => setStore(s)}>
                    {s === "all" ? t("All") : STORES[s]} <span className="games-toolbar__count">{counts(s)}</span>
                  </button>
                ))}
            </div>
            <label className="games-toolbar__sort">
              <span>{t("Sort")}</span>
              <select className="input" value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
                <option value="name">{t("Name")}</option>
                <option value="played">{t("Recently played")}</option>
                <option value="size">{t("Size")}</option>
              </select>
            </label>
          </div>

          {shown.length === 0 ? (
            <EmptyState icon={Search} compact>{t("No game matches the search.")}</EmptyState>
          ) : (
            <div className="games">
              <ul className="games-grid">
                {shown.map((g) => {
                  const x = exeOf(g);
                  return (
                    <li key={g.id}>
                      <button type="button" className={`game-card${selected?.id === g.id ? " game-card--active" : ""}`} aria-pressed={selected?.id === g.id} onClick={() => setSelectedId(g.id)}>
                        <Cover game={g} />
                        <span className="game-card__body">
                          <span className="game-card__name">{g.name}</span>
                          <span className="game-card__meta">
                            <span className={`game-store game-store--${g.store}`}>{STORES[g.store]}</span>
                            {g.sizeBytes != null && <span>{formatBytes(g.sizeBytes, 0)}</span>}
                            <ModeChip tweaks={x ? tweaks[x] : undefined} />
                          </span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              {selected && (
                <Details
                  game={selected}
                  exe={exeOf(selected)}
                  tweaks={exeOf(selected) ? tweaks[exeOf(selected)!] : undefined}
                  sessions={sessionsOf(selected)}
                  elevated={elevated}
                  hasColors={selected.exes.some((e) => settings.display.profiles.some((p) => sameExe(p.exe, exeName(e))))}
                  onExe={(x) => pick(selected, x)}
                  onChange={(next) => change(exeOf(selected)!, next)}
                  onNavigate={onNavigate}
                />
              )}
            </div>
          )}
        </>
      )}
    </PageContainer>
  );
}
