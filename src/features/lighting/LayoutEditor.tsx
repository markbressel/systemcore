import { Box, Cpu, Droplets, Fan, RotateCcw, Wind } from "lucide-react";
import type { ReactNode } from "react";
import { t } from "../../lib/i18n";
import { updateSettings } from "../../stores/settings";
import { Switch } from "../settings/SettingsPage";
import { CASE_SIZES, CASE_STYLES, CASES, changeLayout, DEFAULT_LAYOUT, maxFans, mountsOf, SIZES, type Mount, type PcLayout } from "./layout";

const MOUNT_LABELS: Record<Mount, string> = { front: "Front", top: "Top", rear: "Rear", bottom: "Bottom", side: "Side" };

/** Segmented buttons for one choice. */
function Choice<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div className="tabs pc-layout__choice" role="radiogroup" aria-label={label}>
      {options.map(([v, text]) => (
        <button key={String(v)} type="button" role="radio" aria-checked={value === v} className={`tabs__tab${value === v ? " tabs__tab--active" : ""}`} onClick={() => onChange(v)}>
          {text}
        </button>
      ))}
    </div>
  );
}

const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="pc-layout__row">
      <span>{label}</span>
      {children}
    </div>
  );
}

function Group({ icon: Icon, title, children }: { icon: typeof Fan; title: string; children: ReactNode }) {
  return (
    <div className="pc-layout__group">
      <h3 className="pc-layout__title">
        <Icon aria-hidden="true" /> {title}
      </h3>
      {children}
    </div>
  );
}

/** "Your PC's layout": case style, cooler, fans and parts. Every change shows in the 3D PC at once. */
export function LayoutEditor({ layout }: { layout: PcLayout }) {
  const set = (patch: Partial<PcLayout>) => updateSettings("lighting", { pc: changeLayout(layout, patch) });
  const aio = layout.cooler === "aio";
  const size = layout.fanSize;
  const fits = (m: Mount) => maxFans(m, size, layout.size);

  return (
    <div className="pc-layout">
      <Group icon={Box} title={t("Case")}>
        <span className="pc-layout__sub">{t("Size")}</span>
        <div className="pc-layout__cases" role="radiogroup" aria-label={t("Case size")}>
          {CASE_SIZES.map((id) => (
            <button key={id} type="button" role="radio" aria-checked={layout.size === id} className={`pc-case${layout.size === id ? " pc-case--active" : ""}`} onClick={() => set({ size: id })}>
              <span className={`pc-case__size pc-case__size--${id}`} aria-hidden="true" />
              <span className="pc-case__name">{t(SIZES[id].label)}</span>
              <span className="pc-case__hint">{t(SIZES[id].hint)}</span>
            </button>
          ))}
        </div>
        <span className="pc-layout__sub">{t("Style")}</span>
        <div className="pc-layout__cases" role="radiogroup" aria-label={t("Case style")}>
          {CASE_STYLES.map((id) => (
            <button key={id} type="button" role="radio" aria-checked={layout.case === id} className={`pc-case${layout.case === id ? " pc-case--active" : ""}`} onClick={() => set({ case: id })}>
              <span className={`pc-case__icon pc-case__icon--${id}`} aria-hidden="true" />
              <span className="pc-case__name">{t(CASES[id].label)}</span>
              <span className="pc-case__hint">{t(CASES[id].hint)}</span>
            </button>
          ))}
        </div>
        <Row label={t("Fan size")}>
          <Choice label={t("Fan size")} value={size} options={[[120, "120 mm"], [140, "140 mm"]]} onChange={(v) => set({ fanSize: v })} />
        </Row>
      </Group>

      <Group icon={Droplets} title={t("CPU cooler")}>
        <Row label={t("Type")}>
          <Choice label={t("CPU cooler type")} value={layout.cooler} options={[["aio", t("Liquid (AIO)")], ["air", t("Air tower")]]} onChange={(v) => set({ cooler: v })} />
        </Row>
        {aio ? (
          <>
            <Row label={t("Radiator position")}>
              <Choice label={t("Radiator position")} value={layout.radiator} options={mountsOf(layout, "radiator").map((m) => [m, t(MOUNT_LABELS[m])])} onChange={(v) => set({ radiator: v })} />
            </Row>
            <Row label={t("Radiator size")}>
              <Choice label={t("Radiator size")} value={layout.radiatorFans} options={range(1, Math.min(3, fits(layout.radiator))).map((n) => [n, `${n * size} mm`])} onChange={(v) => set({ radiatorFans: v })} />
            </Row>
          </>
        ) : (
          <Row label={t("Fans on the cooler")}>
            <Choice label={t("Fans on the cooler")} value={layout.towerFans} options={[[1, "1"], [2, "2"]]} onChange={(v) => set({ towerFans: v })} />
          </Row>
        )}
      </Group>

      <Group icon={Fan} title={t("Case fans")}>
        {mountsOf(layout, "fans").map((m) => (
          <Row key={m} label={t(MOUNT_LABELS[m])}>
            {aio && layout.radiator === m ? (
              <span className="pc-layout__taken">
                <Wind aria-hidden="true" /> {t("Radiator is here")}
              </span>
            ) : (
              <Choice
                label={t("{place} fans", { place: t(MOUNT_LABELS[m]) })}
                value={layout.fans[m]}
                options={range(0, fits(m)).map((n) => [n, String(n)])}
                onChange={(v) => set({ fans: { ...layout.fans, [m]: v } })}
              />
            )}
          </Row>
        ))}
      </Group>

      <Group icon={Cpu} title={t("Parts")}>
        <Row label={t("Graphics card")}>
          <Choice label={t("Graphics card mount")} value={layout.gpuMount} options={[["horizontal", t("Horizontal")], ["vertical", t("Vertical")]]} onChange={(v) => set({ gpuMount: v })} />
        </Row>
        <Row label={t("RGB memory modules")}>
          <Choice label={t("RGB memory modules")} value={layout.ramSticks} options={[[2, "2"], [4, "4"]]} onChange={(v) => set({ ramSticks: v })} />
        </Row>
        <Row label={t("LED strip")}>
          <Switch label="LED strip" checked={layout.strip} onChange={(v) => set({ strip: v })} />
        </Row>
      </Group>

      <button type="button" className="button button--ghost pc-layout__reset" onClick={() => updateSettings("lighting", { pc: DEFAULT_LAYOUT })}>
        <RotateCcw className="button__icon" aria-hidden="true" /> {t("Back to the default layout")}
      </button>
    </div>
  );
}
