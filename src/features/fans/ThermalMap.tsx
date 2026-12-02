import { useEffect, useMemo, useRef, useState } from "react";
import { t } from "../../lib/i18n";
import { boardTemps } from "../../lib/tauri";
import { useSettings } from "../../stores/settings";
import { useTelemetry } from "../../stores/telemetry";
import { buildPc } from "../lighting/models";
import type { Kit, Stage } from "../lighting/stage";
import { Stage3D } from "../lighting/Stage3D";
import { SCALE_GRADIENT, SCALE_MAX, SCALE_MIN, tempColor, trend } from "./thermal";

const TREND_MS = 2 * 60_000;
const KEEP_MS = 3 * 60_000;

interface Reading {
  key: string;
  /** 3D part it colors, if any. */
  part?: string;
  label: string;
  temp: number | null;
}

/** 3D cooling map: the user's PC (from My PC), each part colored by its temperature, with the 2-minute change. */
export function ThermalMap() {
  const layout = useSettings().lighting.pc;
  const layoutKey = JSON.stringify(layout);
  const build = useMemo(() => (k: Kit) => buildPc(k, layout), [layoutKey]); // layout via layoutKey
  const stageRef = useRef<Stage | null>(null);
  useEffect(() => stageRef.current?.open(), [build]);

  const { system } = useTelemetry();
  const [board, setBoard] = useState<Record<string, number>>({});
  useEffect(() => {
    const load = () => boardTemps().then((b) => setBoard(Object.fromEntries(b)), () => {});
    load();
    const id = setInterval(load, 3000);
    return () => clearInterval(id);
  }, []);

  const cpu = system?.cpu.temperatureC.value ?? board.cpu ?? null;
  const gpu = system?.gpus.value?.[0]?.temperatureC.value ?? null;
  const boardHot = board.vrm != null || board.chipset != null ? Math.max(board.vrm ?? -99, board.chipset ?? -99) : null;
  const air = board.system ?? null;
  const readings: Reading[] = [
    { key: "cpu", part: "cooler", label: t("Processor"), temp: cpu },
    { key: "gpu", part: "gpu", label: t("Graphics card"), temp: gpu },
    { key: "board", part: "motherboard", label: t("Motherboard"), temp: boardHot },
    { key: "air", part: "fans", label: t("Air in the case"), temp: air },
    { key: "vrm", label: t("CPU power stage (VRM)"), temp: board.vrm ?? null },
    { key: "chipset", label: t("Chipset"), temp: board.chipset ?? null },
    { key: "pcie", label: t("Graphics card slot"), temp: board.pcie ?? null },
  ];

  // Per-reading history for the "cooled down / warmed up" change.
  const history = useRef<Record<string, { at: number; t: number }[]>>({});
  const now = Date.now();
  for (const r of readings) {
    if (r.temp == null) continue;
    const h = (history.current[r.key] ??= []);
    if (!h.length || now - h[h.length - 1].at >= 2000) h.push({ at: now, t: r.temp });
    while (h.length && now - h[0].at > KEEP_MS) h.shift();
  }
  const change = (key: string) => trend(history.current[key] ?? [], TREND_MS);
  const changeText = (d: number | null) => (d == null || Math.abs(d) < 1 ? "" : d < 0 ? `↓ ${Math.round(-d)}°` : `↑ ${Math.round(d)}°`);

  const colors: Record<string, string> = {};
  const labels: Record<string, string> = { case: t("Open the PC") };
  for (const r of readings) {
    if (!r.part) continue;
    if (r.temp != null) colors[r.part] = tempColor(r.temp);
    labels[r.part] = r.temp != null ? `${r.label} · ${Math.round(r.temp)} °C ${changeText(change(r.key))}`.trim() : `${r.label} · ${t("no sensor")}`;
  }
  labels.ram = `${t("Memory")} · ${t("no sensor")}`;
  labels.strip = t("LED strip");
  const labelKey = JSON.stringify(labels);
  useEffect(() => stageRef.current?.relabel(labels), [labelKey]); // labels via labelKey
  const colorKey = JSON.stringify(colors);
  const stableColors = useMemo(() => colors, [colorKey]); // colors via colorKey

  return (
    <div className="lighting lighting--config thermal">
      <section className="panel lighting__view">
        <Stage3D build={build} colors={stableColors} selected={null} onSelect={() => {}} stageRef={stageRef} labels={labels} preview />
        <div className="thermal__legend">
          <span>{SCALE_MIN} °C</span>
          <span className="thermal__scale" style={{ background: SCALE_GRADIENT }} aria-hidden="true" />
          <span>{SCALE_MAX}+ °C</span>
        </div>
        <p className="lighting__legend">
          <span className="lighting__legend-tip">{t("Point at a part to see its temperature · drag to rotate · scroll to zoom")}</span>
        </p>
      </section>
      <section className="panel lighting__side">
        <div className="lighting__scroll">
          <h2 className="panel__title">{t("Temperatures")}</h2>
          <ul className="thermal__list">
            {readings
              .filter((r) => r.temp != null)
              .map((r) => {
                const d = change(r.key);
                const aboveAir = r.key !== "air" && air != null && r.temp != null ? r.temp - air : null;
                return (
                  <li key={r.key} className="thermal__row">
                    <span className="thermal__dot" style={{ background: tempColor(r.temp!) }} aria-hidden="true" />
                    <span className="thermal__name">
                      {r.label}
                      {aboveAir != null && <small>{t("{n} °C above the case air", { n: Math.round(aboveAir) })}</small>}
                    </span>
                    <span className="thermal__temp">{Math.round(r.temp!)} °C</span>
                    <span className={`thermal__trend${d != null && d <= -1 ? " thermal__trend--down" : d != null && d >= 1 ? " thermal__trend--up" : ""}`}>
                      {d == null || Math.abs(d) < 1 ? t("steady") : d < 0 ? t("cooled {n} °C", { n: Math.round(-d) }) : t("warmed {n} °C", { n: Math.round(d) })}
                    </span>
                  </li>
                );
              })}
          </ul>
          <p className="setting__hint">{t("Change over the last 2 minutes. Air in the case is the motherboard's system sensor: what the fans have to work with.")}</p>
        </div>
      </section>
    </div>
  );
}
