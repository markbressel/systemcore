import { Eye, Image as ImageIcon } from "lucide-react";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { t } from "../../lib/i18n";
import { setComparing } from "../../stores/display";
import type { VisionMode } from "../../stores/settings";

type Tab = "colors" | "levels" | "vision";

const BARS = ["#ffffff", "#ffff00", "#00ffff", "#00ff00", "#ff00ff", "#ff0000", "#0000ff", "#000000"];
const SKIN = ["#ffdbc4", "#f1c27d", "#e0ac69", "#c68642", "#8d5524", "#5c3a21"];
const GRAYS = Array.from({ length: 11 }, (_, i) => Math.round((i / 10) * 255));

/**
 * Plates with a hidden number in colors the given color vision confuses (in the spirit of Ishihara plates):
 * red-green plates for protan/deutan, blue-yellow for tritan. Seeded, so a plate looks the same every time.
 */
function Plate({ digit, figure, ground, label }: { digit: string; figure: string[]; ground: string[]; label: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current!;
    const size = 220;
    c.width = c.height = size;
    const g = c.getContext("2d")!;
    // The number as a mask.
    const mask = document.createElement("canvas");
    mask.width = mask.height = size;
    const mg = mask.getContext("2d")!;
    mg.fillStyle = "#000";
    mg.font = `bold ${size * 0.62}px sans-serif`;
    mg.textAlign = "center";
    mg.textBaseline = "middle";
    mg.fillText(digit, size / 2, size / 2 + 6);
    const inMask = (x: number, y: number) => mg.getImageData(Math.round(x), Math.round(y), 1, 1).data[3] > 0;
    let seed = digit.charCodeAt(0) * 7919;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    g.clearRect(0, 0, size, size);
    for (let i = 0; i < 1400; i++) {
      const a = rnd() * Math.PI * 2;
      const r = Math.sqrt(rnd()) * (size / 2 - 8);
      const x = size / 2 + Math.cos(a) * r;
      const y = size / 2 + Math.sin(a) * r;
      const dot = 2.5 + rnd() * 4.5;
      const pal = inMask(x, y) ? figure : ground;
      g.fillStyle = pal[Math.floor(rnd() * pal.length)];
      g.beginPath();
      g.arc(x, y, dot, 0, Math.PI * 2);
      g.fill();
    }
  }, [digit, figure, ground]);
  return (
    <figure className="test-image__plate">
      <canvas ref={ref} role="img" aria-label={label} />
      <figcaption>{label}</figcaption>
    </figure>
  );
}

const RED_GREEN = { figure: ["#d98a4f", "#e39a5b", "#cf7d45", "#dd9150"], ground: ["#9ea65c", "#a9b067", "#939d55", "#b0b56f"] };
const BLUE_YELLOW = { figure: ["#7d94c4", "#8aa0cf", "#7189bb"], ground: ["#9fb59a", "#a9bca2", "#95ac90"] };

/** Test pictures for the display settings: colors, shadow/highlight detail and color-vision plates, with "hold to compare". */
export function TestImage({ vision }: { vision: VisionMode }) {
  const [tab, setTab] = useState<Tab>("colors");
  // Choosing a color-vision correction switches to the plates that show its effect.
  useEffect(() => {
    if (vision !== "none") setTab("vision");
  }, [vision]);
  // Never leave the picture in "original" mode when this goes away.
  useEffect(() => () => setComparing(false), []);

  const hold = {
    onPointerDown: () => setComparing(true),
    onPointerUp: () => setComparing(false),
    onPointerLeave: () => setComparing(false),
    onKeyDown: (e: KeyboardEvent) => (e.key === " " || e.key === "Enter") && setComparing(true),
    onKeyUp: () => setComparing(false),
    onBlur: () => setComparing(false),
  };

  return (
    <section className="settings test-image">
      <div className="panel__header">
        <h2 className="panel__title">
          <ImageIcon className="panel__icon" aria-hidden="true" /> {t("Test picture")}
        </h2>
        <div className="tabs" role="tablist" aria-label={t("Test picture")}>
          {(
            [
              ["colors", "Colors"],
              ["levels", "Shadows & highlights"],
              ["vision", "Color vision"],
            ] as const
          ).map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} className={`tabs__tab${tab === id ? " tabs__tab--active" : ""}`} onClick={() => setTab(id)}>
              {t(label)}
            </button>
          ))}
        </div>
      </div>

      {tab === "colors" && (
        <div className="test-image__colors">
          <div className="test-image__bars">
            {BARS.map((c) => (
              <span key={c} style={{ background: c }} />
            ))}
          </div>
          {["#ff0000", "#00ff00", "#0000ff", "#ffffff"].map((c) => (
            <div key={c} className="test-image__ramp" style={{ background: `linear-gradient(90deg, #000, ${c})` }} />
          ))}
          <div className="test-image__row">
            {SKIN.map((c) => (
              <span key={c} className="test-image__swatch" style={{ background: c }} title={t("Skin tone")} />
            ))}
            {GRAYS.map((v) => (
              <span key={v} className="test-image__swatch test-image__swatch--gray" style={{ background: `rgb(${v} ${v} ${v})` }} />
            ))}
          </div>
          <p className="setting__hint">{t("Bars should be clean, ramps smooth without bands, skin tones natural and every gray step different from the next.")}</p>
        </div>
      )}

      {tab === "levels" && (
        <div className="test-image__levels">
          <div className="test-image__steps">
            {Array.from({ length: 11 }, (_, i) => i * 2).map((v) => (
              <span key={v} style={{ background: `rgb(${v} ${v} ${v})`, color: "#666" }}>
                {v}
              </span>
            ))}
          </div>
          <div className="test-image__steps">
            {Array.from({ length: 11 }, (_, i) => 235 + i * 2).map((v) => (
              <span key={v} style={{ background: `rgb(${v} ${v} ${v})`, color: "#888" }}>
                {v}
              </span>
            ))}
          </div>
          <p className="setting__hint">{t("You should just see the difference between neighboring squares in both rows. If the dark ones merge, raise gamma or brightness; if the light ones merge, lower contrast.")}</p>
        </div>
      )}

      {tab === "vision" && (
        <div className="test-image__vision">
          <div className="test-image__plates">
            {vision !== "tritan" && <Plate digit="7" {...RED_GREEN} label={t("Red-green plate (protan, deutan)")} />}
            {vision !== "tritan" && <Plate digit="3" {...RED_GREEN} label={t("Red-green plate (protan, deutan)")} />}
            {(vision === "none" || vision === "tritan") && <Plate digit="5" {...BLUE_YELLOW} label={t("Blue-yellow plate (tritan)")} />}
          </div>
          <p className="setting__hint">
            {vision === "none"
              ? t("If a number is hard to read, try the color-vision correction below; with the right type the number gets easier to see.")
              : t("With the correction on, the number should stand out better. Hold the button below to compare with the original.")}
          </p>
        </div>
      )}

      <button type="button" className="button button--secondary test-image__compare" {...hold}>
        <Eye className="button__icon" aria-hidden="true" /> {t("Hold to see the original")}
      </button>
    </section>
  );
}
