import { MonitorCog } from "lucide-react";
import { useEffect, useState } from "react";
import { ConfirmDialog } from "../../components/feedback/ConfirmDialog";
import { t } from "../../lib/i18n";
import { getDisplayModes, keepDisplayMode, revertDisplayMode, setDisplayMode, type DisplayMode, type Scaling } from "../../lib/tauri";
import { refreshDisplays } from "../../stores/display";

const REVERT_SECS = 15;
const SCALING: [Scaling, string][] = [
  ["default", "Keep aspect ratio (driver default)"],
  ["stretch", "Full panel (stretch)"],
  ["center", "Centered (no scaling)"],
];
const res = (m: DisplayMode) => `${m.width}×${m.height}`;

/** Resolution, refresh rate and scaling of one display. A change must be confirmed within 15 s or it reverts. */
export function ModeCard({ id }: { id: string }) {
  const [modes, setModes] = useState<Awaited<ReturnType<typeof getDisplayModes>> | null>(null);
  const [resolution, setResolution] = useState("");
  const [hz, setHz] = useState(0);
  const [scaling, setScaling] = useState<Scaling>("default");
  const [left, setLeft] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = () =>
    getDisplayModes(id)
      .then((m) => {
        setModes(m);
        setResolution(res(m.current));
        setHz(m.current.hz);
        setScaling(m.scaling);
      })
      .catch((e) => setError(String(e)));
  useEffect(() => void load(), [id]);

  // Countdown to the automatic revert (the backend reverts too, should this window stop answering).
  useEffect(() => {
    if (left == null) return;
    if (left <= 0) return void finish(false);
    const timer = setTimeout(() => setLeft(left - 1), 1000);
    return () => clearTimeout(timer);
  }, [left]);

  if (!modes) return error ? <p className="setting__hint u-danger">{t(error)}</p> : null;
  const resolutions = [...new Set(modes.modes.map(res))];
  const rates = [...new Set(modes.modes.filter((m) => res(m) === resolution).map((m) => m.hz))].sort((a, b) => b - a);
  const target = modes.modes.find((m) => res(m) === resolution && m.hz === hz) ?? null;
  const changed = !!target && (res(target) !== res(modes.current) || target.hz !== modes.current.hz || scaling !== modes.scaling);

  const apply = async () => {
    if (!target) return;
    setError(null);
    try {
      await setDisplayMode(id, target, scaling);
      setLeft(REVERT_SECS);
    } catch (e) {
      setError(String(e));
    }
  };
  async function finish(keep: boolean) {
    setLeft(null);
    await (keep ? keepDisplayMode(id) : revertDisplayMode(id)).catch((e) => setError(String(e)));
    await load();
    void refreshDisplays();
  }

  return (
    <>
      <h3 className="display__sub">
        <MonitorCog aria-hidden="true" /> {t("Resolution and refresh rate")}
      </h3>
      <div className="setting">
        <div className="setting__text">
          <div className="setting__title">{t("Resolution")}</div>
          <div className="setting__hint">{t("Now: {mode} at {hz} Hz", { mode: res(modes.current), hz: modes.current.hz })}</div>
        </div>
        <div className="setting__control">
          <select
            className="input"
            value={resolution}
            aria-label={t("Resolution")}
            onChange={(e) => {
              const r = e.target.value;
              setResolution(r);
              // Keep the refresh rate if the new resolution has it, else take its highest.
              const list = modes.modes.filter((m) => res(m) === r).map((m) => m.hz);
              if (!list.includes(hz)) setHz(Math.max(...list));
            }}
          >
            {resolutions.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="setting">
        <div className="setting__text">
          <div className="setting__title">{t("Refresh rate")}</div>
          <div className="setting__hint">{t("Higher is smoother in games, if the monitor and cable support it.")}</div>
        </div>
        <div className="setting__control">
          <select className="input" value={hz} aria-label={t("Refresh rate")} onChange={(e) => setHz(Number(e.target.value))}>
            {rates.map((r) => (
              <option key={r} value={r}>
                {r} Hz
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="setting">
        <div className="setting__text">
          <div className="setting__title">{t("Scaling")}</div>
          <div className="setting__hint">{t("How a picture smaller than the panel fills it, e.g. a game in 1920×1080 on a 1440p monitor. Not every driver allows changing it.")}</div>
        </div>
        <div className="setting__control">
          <select className="input" value={scaling} aria-label={t("Scaling")} onChange={(e) => setScaling(e.target.value as Scaling)}>
            {SCALING.map(([v, label]) => (
              <option key={v} value={v}>
                {t(label)}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="display__apply">
        <button type="button" className="button button--primary" disabled={!changed} onClick={() => void apply()}>
          {t("Apply")}
        </button>
        {error && <span className="u-danger">{t(error)}</span>}
      </div>
      {left != null && (
        <ConfirmDialog title={t("Keep these display settings?")} confirm={t("Keep")} onConfirm={() => void finish(true)} onCancel={() => void finish(false)}>
          {t("If the picture looks wrong, do nothing: the previous settings come back in {n} s.", { n: left })}
        </ConfirmDialog>
      )}
    </>
  );
}
