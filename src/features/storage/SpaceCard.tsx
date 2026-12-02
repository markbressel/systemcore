import { ArrowUp, ChevronRight, File, Folder, FolderOpen, HardDrive, House, PieChart, Search, X } from "lucide-react";
import { useState, useSyncExternalStore } from "react";
import { LoadingState } from "../../components/feedback/States";
import { HardwareCard } from "../../components/hardware/HardwareCard";
import { formatBytes } from "../../lib/format";
import { t } from "../../lib/i18n";
import { revealPath, scanFolder } from "../../lib/tauri";
import type { DiskInfo, FolderScan } from "../../types/telemetry";

const SHOWN = 25;
const isPath = (s: string) => /^[a-z]:\\/i.test(s.trim());
const withSlash = (p: string) => (p.endsWith("\\") ? p : p + "\\");

/** "C:\Users\Mark" -> [["C:\", "C:\"], ["Users", "C:\Users"], ["Mark", "C:\Users\Mark"]]. */
function crumbs(path: string): [string, string][] {
  const parts = path.split("\\").filter(Boolean);
  let acc = "";
  return parts.map((p, i) => {
    acc = i === 0 ? `${p}\\` : `${acc}${i > 1 ? "\\" : ""}${p}`;
    return [i === 0 ? `${p}\\` : p, acc];
  });
}

// The scan lives outside the card, so switching pages neither stops a running measurement nor loses its result.
interface SpaceState {
  scan: FolderScan | null;
  /** What is being measured right now, for the loading text. */
  loading: string | null;
  error: string | null;
  /** Where "My user folder" led, to light up the right tile while browsing inside it. */
  userRoot: string | null;
}
let state: SpaceState = { scan: null, loading: null, error: null, userRoot: null };
const listeners = new Set<() => void>();
const set = (patch: Partial<SpaceState>) => {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => void listeners.delete(l);
};
// Only the latest request may update the card.
let latest = 0;

function scanPath(path?: string) {
  const id = ++latest;
  set({ loading: path ?? t("your user folder"), error: null });
  scanFolder(path)
    .then((s) => id === latest && set(path ? { scan: s } : { scan: s, userRoot: s.path }))
    .catch((e) => id === latest && set({ error: t(String(e)) }))
    .finally(() => id === latest && set({ loading: null }));
}

/** "What takes up space": sizes of everything in a folder, largest first; click a folder to look inside. */
export function SpaceCard({ drives }: { drives: DiskInfo[] }) {
  const { scan, loading, error, userRoot } = useSyncExternalStore(subscribe, () => state);
  const [query, setQuery] = useState("");

  const open = (path?: string) => {
    setQuery("");
    scanPath(path);
  };

  const q = isPath(query) ? "" : query.trim().toLowerCase();
  const matches = scan ? scan.entries.filter((e) => !q || e.name.toLowerCase().includes(q)) : [];
  const largest = scan?.entries[0]?.bytes || 1;
  const here = scan?.path.toLowerCase() ?? "";
  const inUser = !!userRoot && here.startsWith(userRoot.toLowerCase());
  const active = (root: string) => !inUser && here.startsWith(withSlash(root).toLowerCase());

  return (
    <HardwareCard title={t("What takes up space")} icon={PieChart}>
      <p className="page__note">{t("Pick where to look. Folders are measured with everything inside them, largest first.")}</p>
      <div className="space__places" role="group" aria-label={t("Where to look")}>
        <button type="button" className={`space-place${inUser ? " space-place--active" : ""}`} disabled={loading != null} onClick={() => open()}>
          <House className="space-place__icon" aria-hidden="true" />
          <span className="space-place__name">{t("My user folder")}</span>
          <span className="space-place__meta">{t("Documents, Downloads, Desktop…")}</span>
        </button>
        {drives.map((d) => {
          const used = d.totalBytes - d.availableBytes;
          const pct = d.totalBytes > 0 ? (used / d.totalBytes) * 100 : 0;
          return (
            <button key={d.mountPoint} type="button" className={`space-place${active(d.mountPoint) ? " space-place--active" : ""}`} disabled={loading != null} onClick={() => open(withSlash(d.mountPoint))}>
              <HardDrive className="space-place__icon" aria-hidden="true" />
              <span className="space-place__name">{t("Drive {d}", { d: d.mountPoint.replace(/\\$/, "") })}</span>
              <span className="space-place__meta">{t("{free} free of {total}", { free: formatBytes(d.availableBytes, 0), total: formatBytes(d.totalBytes, 0) })}</span>
              <span className="space-place__bar metric-indicator metric-indicator--thin metric-indicator--storage" aria-hidden="true">
                <span className="metric-indicator__fill" style={{ width: `${pct}%` }} />
              </span>
            </button>
          );
        })}
      </div>

      <form
        className="space-search"
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          if (isPath(query)) open(query.trim());
        }}
      >
        <Search className="space-search__icon" aria-hidden="true" />
        <input
          className="input space-search__input"
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={scan ? t("Search this folder, or type a path like D:\\Games and press Enter") : t("Type a folder path like D:\\Games and press Enter")}
          aria-label={t("Search this folder or open a path")}
        />
        {query && (
          <button type="button" className="button button--ghost space-search__clear" onClick={() => setQuery("")} aria-label={t("Clear")}>
            <X className="button__icon" aria-hidden="true" />
          </button>
        )}
        {isPath(query) && (
          <button type="submit" className="button button--primary" disabled={loading != null}>
            <FolderOpen className="button__icon" aria-hidden="true" /> {t("Open")}
          </button>
        )}
      </form>

      {error && <p className="page__note u-danger">{error}</p>}
      {loading ? (
        <LoadingState label={t("Measuring {path}… big drives can take a minute.", { path: loading })} />
      ) : !scan ? (
        <p className="space__hint">{t("Choose your user folder or a drive above to see what fills it.")}</p>
      ) : (
        <>
          <nav className="space__path" aria-label={t("Current folder")}>
            {scan.parent && (
              <button type="button" className="button button--ghost" onClick={() => open(scan.parent!)} aria-label={t("Up one folder")} title={t("Up one folder")}>
                <ArrowUp className="button__icon" aria-hidden="true" />
              </button>
            )}
            <ol className="space__crumbs">
              {crumbs(scan.path).map(([label, path], i, all) => (
                <li key={path}>
                  {i > 0 && <ChevronRight className="space__sep" aria-hidden="true" />}
                  {i === all.length - 1 ? (
                    <span aria-current="location">{label}</span>
                  ) : (
                    <button type="button" className="space__crumb" onClick={() => open(path)}>
                      {label}
                    </button>
                  )}
                </li>
              ))}
            </ol>
            <strong className="u-mono">{formatBytes(scan.totalBytes)}</strong>
          </nav>
          <ul className="space__list">
            {matches.slice(0, SHOWN).map((e) => {
              const Icon = e.isDir ? Folder : File;
              return (
                <li key={e.path} className="space__row">
                  <button type="button" className="space__name" disabled={!e.isDir} onClick={() => open(e.path)} title={e.isDir ? t("Look inside") : e.name}>
                    <Icon className="space__icon" aria-hidden="true" />
                    <span className="u-break">{e.name}</span>
                  </button>
                  <span className="space__bar metric-indicator metric-indicator--thin metric-indicator--storage" aria-hidden="true">
                    <span className="metric-indicator__fill" style={{ width: `${(e.bytes / largest) * 100}%` }} />
                  </span>
                  <span className="space__size u-mono">{formatBytes(e.bytes)}</span>
                  <button type="button" className="button button--ghost" onClick={() => void revealPath(e.path)} aria-label={t("Show {name} in Explorer", { name: e.name })} title={t("Show in Explorer")}>
                    <FolderOpen className="button__icon" aria-hidden="true" />
                  </button>
                </li>
              );
            })}
            {scan.entries.length === 0 && <li className="page__note">{t("This folder is empty, or Windows does not allow looking inside.")}</li>}
            {scan.entries.length > 0 && matches.length === 0 && <li className="page__note">{t("Nothing here matches \"{q}\".", { q: query.trim() })}</li>}
          </ul>
          {matches.length > SHOWN && <p className="page__note">{t("Showing the {n} largest of {total}.", { n: SHOWN, total: matches.length })}</p>}
        </>
      )}
    </HardwareCard>
  );
}
