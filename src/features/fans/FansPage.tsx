import { Fan, RotateCcw, ShieldAlert, ShieldCheck } from "lucide-react";
import { lazy, Suspense, useEffect, useState } from "react";
import { EmptyState, LoadingState } from "../../components/feedback/States";
import { PageContainer } from "../../components/layout/PageContainer";
import { t } from "../../lib/i18n";
import { isElevated, listFans, resetFan, restartAsAdmin, setFanCurve, type FanInfo, type FanList } from "../../lib/tauri";
import { updateSettings, useSettings } from "../../stores/settings";
import { useTelemetry } from "../../stores/telemetry";
import { CurveEditor } from "./CurveEditor";
import { defaultCurve, speedAt, type Point } from "./curve";

/** Mirror fans::HOT_C and fans::FLOOR in src-tauri/src/platform/windows/fans.rs. */
const HOT_C = 88;
const FLOOR = 30;

// three.js is large: the map loads with the page's first paint, not with the app.
const ThermalMap = lazy(() => import("./ThermalMap").then((m) => ({ default: m.ThermalMap })));

const fanName = (f: FanInfo) => (f.kind === "gpu" ? f.name : f.kind === "cpu" ? t("Processor cooler") : t("Case fans"));

/** Cooling: the 3D temperature map, then one BIOS-style fan curve each for the graphics card, CPU cooler and case. */
export function FansPage() {
  const [list, setList] = useState<FanList | null>(null);
  const [drafts, setDrafts] = useState<Record<string, Point[]>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [elevated, setElevated] = useState(true);
  const saved = useSettings().fans.curves;
  const { system } = useTelemetry();
  const gpus = system?.gpus.value ?? [];
  const cpuTemp = system?.cpu.temperatureC.value ?? null;

  // Polled: live RPM of the motherboard headers, and curves the backend dropped (heat guard).
  useEffect(() => {
    const load = () => listFans().then(setList, (e) => setError(String(e)));
    load();
    void isElevated().then(setElevated).catch(() => {});
    const id = setInterval(load, 3000);
    return () => clearInterval(id);
  }, []);

  const run = async (id: string, action: () => Promise<void>) => {
    setBusy(id);
    setError(null);
    try {
      await action();
      setList(await listFans());
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(null);
    }
  };

  const apply = (f: FanInfo, curve: Point[]) =>
    run(f.id, async () => {
      await setFanCurve(f.id, curve);
      updateSettings("fans", { curves: { ...saved, [f.id]: { curve } } });
      setDrafts(({ [f.id]: _, ...rest }) => rest);
    });

  const automatic = (f: FanInfo) =>
    run(f.id, async () => {
      await resetFan(f.id);
      const { [f.id]: _, ...rest } = saved;
      updateSettings("fans", { curves: rest });
      setDrafts(({ [f.id]: _d, ...others }) => others);
    });

  const card = (f: FanInfo) => {
    const draft = drafts[f.id];
    const curve = draft ?? f.curve ?? saved[f.id]?.curve ?? defaultCurve(f);
    const gpu = gpus.find((g) => g.id === f.id);
    // Mirrors fans::source_temp: card -> its own, cooler -> processor, case -> the hotter of processor and cards.
    const gpuTemps = gpus.map((g) => g.temperatureC.value).filter((v): v is number => v != null);
    const temp =
      f.kind === "gpu"
        ? (gpu?.temperatureC.value ?? null)
        : f.kind === "cpu"
          ? cpuTemp
          : [cpuTemp, ...gpuTemps].reduce<number | null>((a, b) => (b == null ? a : a == null ? b : Math.max(a, b)), null);
    const follows = f.kind === "gpu" ? t("the card itself") : f.kind === "cpu" ? t("the processor") : t("the hotter of processor and graphics card");
    const speed =
      f.kind !== "gpu"
        ? f.members.map((m) => `${m.rpm} RPM`).join(" · ") || "–"
        : gpu?.fanRpm.value != null
          ? `${gpu.fanRpm.value} RPM`
          : gpu?.fanPercent.value != null
            ? `${Math.round(gpu.fanPercent.value)}%`
            : t("stopped");
    const update = (c: Point[]) => setDrafts((d) => ({ ...d, [f.id]: c }));
    return (
      <section className="settings fans__card" key={f.id}>
        <div className="panel__header">
          <h2 className="panel__title">
            <Fan className="panel__icon" aria-hidden="true" /> {fanName(f)}
          </h2>
          <span className={`fans__mode${f.curve ? " fans__mode--on" : ""}`}>{f.curve ? t("Your curve") : f.kind === "gpu" ? t("Driver") : t("BIOS")}</span>
        </div>
        <dl className="fans__facts">
          <div>
            <dt>{t("Follows")}</dt>
            <dd>
              {follows}: {temp != null ? `${Math.round(temp)} °C` : t("no temperature")}
            </dd>
          </div>
          <div>
            <dt>{t("This curve now")}</dt>
            <dd>{temp != null ? `${Math.round(temp)} °C → ${temp >= HOT_C ? 100 : speedAt(curve, temp)}%` : "–"}</dd>
          </div>
          <div>
            <dt>{t("Measured speed")}</dt>
            <dd>{speed}</dd>
          </div>
          {f.kind !== "gpu" && (
            <div>
              <dt>{t("Headers")}</dt>
              <dd>
                {f.headers.map((h) => {
                  const m = f.members.find((x) => x.name === h);
                  return (
                    <span key={h} className={`fans__header${m ? " fans__header--on" : ""}`}>
                      {h} {m ? `${m.rpm} RPM` : t("empty")}
                    </span>
                  );
                })}
              </dd>
            </div>
          )}
        </dl>
        {f.kind === "case" && (
          <p className="fans__note">{t("The curve drives every case fan header at once. Several fans on one header (splitter or fan hub) report the speed of one of them only, but all of them follow the curve.")}</p>
        )}
        <CurveEditor curve={curve} limits={f} now={temp} onChange={update} />
        <div className="fans__actions">
          <button type="button" className="button button--secondary" disabled={!f.curve || busy === f.id} onClick={() => void automatic(f)}>
            <RotateCcw className="button__icon" aria-hidden="true" /> {f.kind === "gpu" ? t("Back to the driver") : t("Back to the BIOS")}
          </button>
          <button type="button" className="button button--primary" disabled={busy === f.id || (!!f.curve && !draft)} onClick={() => void apply(f, curve)}>
            {t("Apply curve")}
          </button>
        </div>
      </section>
    );
  };

  const gpuFans = list?.fans.filter((f) => f.kind === "gpu") ?? [];
  const boardFans = list?.fans.filter((f) => f.kind !== "gpu") ?? [];
  return (
    <PageContainer title={t("Cooling")} subtitle={t("Where your PC is hot or cool, and one fan curve each for the graphics card, the processor cooler and the case fans, like in the BIOS.")}>
      <Suspense fallback={<LoadingState />}>
        <ThermalMap />
      </Suspense>
      {error && (
        <div className="notice notice--danger" role="alert">
          <ShieldAlert aria-hidden="true" /> {t(error)}
        </div>
      )}
      {list === null ? (
        <LoadingState label={t("Looking for fans…")} />
      ) : (
        <>
          <h2 className="fans__group">{t("Fan curves")}</h2>
          {gpuFans.length ? gpuFans.map(card) : <EmptyState icon={Fan} compact>{t("No graphics card fan SystemCore can control was found. Supported: AMD Radeon RX 5000 and newer, and NVIDIA cards (with SystemCore running as administrator).")}</EmptyState>}
          {list.caseError ? (
            <div className="notice">
              <ShieldCheck aria-hidden="true" /> {t(list.caseError)}
              {!elevated && (
                <button type="button" className="button button--secondary" onClick={() => void restartAsAdmin()}>
                  {t("Restart as administrator")}
                </button>
              )}
            </div>
          ) : boardFans.length ? (
            boardFans.map(card)
          ) : (
            <EmptyState icon={Fan} compact>{t("No fan is connected to the motherboard's fan headers.")}</EmptyState>
          )}
        </>
      )}
      <p className="setting__hint">
        {t("For safety: a curve never goes below {floor}%, a fan runs at full speed from {hot} °C, and every fan goes back to the driver / BIOS when SystemCore quits. Your curves come back when SystemCore starts.", { hot: HOT_C, floor: FLOOR })}
      </p>
    </PageContainer>
  );
}
