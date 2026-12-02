import { Palette } from "lucide-react";
import { useEffect, useMemo, useRef } from "react";
import { PageContainer } from "../../components/layout/PageContainer";
import type { PageId } from "../../components/layout/navigation";
import { t } from "../../lib/i18n";
import { DEFAULT_ACCENT } from "../../stores/lighting";
import { useSettings } from "../../stores/settings";
import { LayoutEditor } from "./LayoutEditor";
import { buildPc, PART_LABELS, PC_PARTS } from "./models";
import type { Kit, Stage } from "./stage";
import { Stage3D } from "./Stage3D";

/** "My PC": the user builds their PC's look (case, cooler, fans, parts); PC lighting then shows this PC. */
export function MyPcPage({ onNavigate }: { onNavigate: (p: PageId) => void }) {
  const settings = useSettings();
  const layout = settings.lighting.pc;
  const layoutKey = JSON.stringify(layout);
  const build = useMemo(() => (k: Kit) => buildPc(k, layout), [layoutKey]); // layout via layoutKey
  const stageRef = useRef<Stage | null>(null);
  // Every change rebuilds the scene: open it straight away, so the inside is what you see.
  useEffect(() => stageRef.current?.open(), [build]);

  // Light every part in the app color, so the whole build is visible (real colors are set on PC lighting).
  const accent = settings.appearance.accent ?? DEFAULT_ACCENT;
  const colors = useMemo(() => Object.fromEntries(Object.keys(PC_PARTS).map((p) => [p, accent])), [accent]);
  const labels = useMemo(() => {
    const out: Record<string, string> = { case: t("Open the PC") };
    for (const p of Object.keys(PC_PARTS)) out[p] = t(PART_LABELS[p]);
    return out;
  }, []);

  return (
    <PageContainer
      title={t("My PC")}
      subtitle={t("Build your PC's look: case size and style, CPU cooler, fans and parts. PC lighting shows this PC, ready to color.")}
      actions={
        <button type="button" className="button button--primary" onClick={() => onNavigate("lighting")}>
          <Palette className="button__icon" aria-hidden="true" /> {t("Color my PC")}
        </button>
      }
    >
      <div className="lighting lighting--config">
        <section className="panel lighting__view">
          <Stage3D build={build} colors={colors} selected={null} onSelect={() => {}} stageRef={stageRef} labels={labels} preview />
          <p className="lighting__legend">
            <span className="lighting__legend-tip">{t("Drag to rotate · scroll to zoom · every change shows here at once")}</span>
          </p>
        </section>
        <section className="panel lighting__side">
          {/* Only the inside scrolls: the panel and its corner marks stay put. */}
          <div className="lighting__scroll">
            <h2 className="panel__title">{t("Your PC's layout")}</h2>
            <LayoutEditor layout={layout} />
          </div>
        </section>
      </div>
    </PageContainer>
  );
}
