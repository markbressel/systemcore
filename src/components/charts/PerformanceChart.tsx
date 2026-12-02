import { Maximize2, MousePointerClick, RefreshCw, X, ZoomOut } from "lucide-react";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import { HISTORY_LENGTH } from "../../stores/telemetry";
import { StatusBadge } from "../feedback/StatusBadge";
import { t } from "../../lib/i18n";

export interface Series {
  data: (number | null)[];
  /** CSS color, normally a token such as var(--color-chart-cpu). */
  color: string;
  label: string;
}

interface Props {
  title?: string;
  /** Analysis window title when the chart has no title of its own (it is on the surrounding card). */
  name?: string;
  series: Series[];
  /** Value formatter including unit, used for axis and tooltip. */
  format: (v: number) => string;
  /** Fixed max (e.g. 100 for %). Omit to auto-scale. */
  max?: number;
  size?: "sm" | "md" | "lg";
  stale?: boolean;
  /** Slots on the x axis (default: the live 60 s window). */
  length?: number;
  /** Left axis label and tooltip time for a slot `n` steps before the newest. */
  startLabel?: string;
  agoLabel?: (n: number) => string;
}

const liveAgo = (n: number) => (n === 0 ? t("now") : t("{n}s ago", { n }));

// Gaps (null) break the line instead of being drawn as zero. Coordinates are in pixels (sx per slot,
// sy per percent of height): a stretched viewBox renders jagged lines in Chromium.
function paths(data: (number | null)[], max: number, length: number, sx: number, sy: number) {
  const offset = length - data.length;
  const segments: [number, number][][] = [];
  let cur: [number, number][] = [];
  data.forEach((v, i) => {
    if (v == null) {
      if (cur.length) segments.push(cur);
      cur = [];
    } else {
      cur.push([(offset + i) * sx, (100 - (Math.min(v, max) / max) * 100) * sy]);
    }
  });
  if (cur.length) segments.push(cur);
  return segments.map((seg) => {
    const line = seg.map(([x, y], i) => `${i ? "L" : "M"}${x},${y}`).join("");
    return { line, area: `${line}L${seg[seg.length - 1][0]},${100 * sy}L${seg[0][0]},${100 * sy}Z` };
  });
}

const valueAt = (data: (number | null)[], slot: number, length: number) => data[slot - (length - data.length)] ?? null;
const pad = (d: (number | null)[], length: number) => [...Array<null>(Math.max(0, length - d.length)).fill(null), ...d.slice(-length)];

interface PlotProps {
  series: Series[];
  format: (v: number) => string;
  max?: number;
  length: number;
  agoLabel: (n: number) => string;
  startLabel: string;
  endLabel: string;
  stale?: boolean;
  /** Accessible name. */
  label: string;
  /** Hover tooltip with values. */
  tooltip: boolean;
  /** Snapshot (analysis window): no scroll animation. */
  frozen?: boolean;
  /** Inline chart: a click opens the analysis window. */
  onOpen?: () => void;
  /** Analysis window: dragging selects slots a..b (inclusive) to zoom into. */
  onSelect?: (a: number, b: number) => void;
}

function Plot({ series, format, max, length, agoLabel, startLabel, endLabel, stale, label, tooltip, frozen, onOpen, onSelect }: PlotProps) {
  const LAST = length - 1;
  const [hover, setHover] = useState<number | null>(null);
  // Slot where a drag started and where it is now.
  const [drag, setDrag] = useState<[number, number] | null>(null);
  const plot = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = plot.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setBox({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const sx = box.w / LAST;
  const sy = box.h / 100;
  // Each new sample restarts a one-step scroll animation, so the trace glides left instead of jumping.
  const [sample, setSample] = useState(0);
  const firstData = series[0]?.data;
  useEffect(() => setSample((n) => n + 1), [firstData]);
  const peak = Math.max(1, ...series.flatMap((s) => s.data.filter((v): v is number => v != null)));
  const scale = max ?? peak * 1.15;
  const summary = series.map((s) => `${s.label} ${s.data.at(-1) == null ? t("not available") : format(s.data.at(-1)!)}`).join(", ");

  const slotAt = (e: PointerEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(LAST, Math.round(((e.clientX - r.left) / r.width) * LAST)));
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const slot = slotAt(e);
    if (tooltip) setHover(slot);
    if (drag) setDrag([drag[0], slot]);
  };
  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const slot = slotAt(e);
    setDrag([slot, slot]);
  };
  const onUp = () => {
    if (!drag) return;
    const [a, b] = [Math.min(...drag), Math.max(...drag)];
    setDrag(null);
    // At least 3 slots, or a plain click would zoom.
    if (b - a >= 2) {
      setHover(null);
      onSelect?.(a, b);
    }
  };

  const pos = hover == null ? 0 : (hover / LAST) * 100;
  const ago = hover == null ? 0 : LAST - hover;

  return (
    <div
      ref={plot}
      className={`chart__plot${onOpen ? " chart__plot--open" : ""}${onSelect ? " chart__plot--select" : ""}`}
      onPointerMove={tooltip || onSelect ? onMove : undefined}
      onPointerDown={onSelect ? onDown : undefined}
      onPointerUp={onSelect ? onUp : undefined}
      onPointerCancel={() => setDrag(null)}
      onPointerLeave={() => setHover(null)}
      onClick={onOpen}
    >
      <svg viewBox={`0 0 ${box.w || 1} ${box.h || 1}`} style={{ ["--chart-step" as string]: `${sx}px` }} role="img" aria-label={`${label}. ${t("Latest:")} ${summary}`}>
        {[25, 50, 75].map((y) => (
          <line key={y} x1="0" x2={box.w} y1={y * sy} y2={y * sy} className="chart__grid" />
        ))}
        <g className={frozen ? undefined : "chart__scroll"} key={sample}>
          {series.map((s) =>
            box.w > 0 &&
            paths(s.data, scale, length, sx, sy).map((p, i) => (
              <g key={`${s.label}${i}`}>
                <path d={p.area} fill={s.color} opacity="0.08" />
                <path d={p.line} fill="none" stroke={s.color} strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round" />
              </g>
            )),
          )}
        </g>
      </svg>
      <span className="chart__axis chart__axis--max">{format(scale)}</span>
      {tooltip && (
        <>
          <span className="chart__axis chart__axis--start">{startLabel}</span>
          <span className="chart__axis chart__axis--end">{endLabel}</span>
        </>
      )}
      {stale && (
        <span className="chart__stale">
          <StatusBadge tone="warning">{t("Stale")}</StatusBadge>
        </span>
      )}
      {drag && drag[0] !== drag[1] && (
        <div className="chart__selection" style={{ left: `${(Math.min(...drag) / LAST) * 100}%`, width: `${(Math.abs(drag[1] - drag[0]) / LAST) * 100}%` }} />
      )}
      {hover != null && (
        <>
          <div className="chart__cursor" style={{ left: `${pos}%` }} />
          <div className="chart__tooltip" style={pos > 60 ? { right: `${100 - pos}%`, marginRight: 8 } : { left: `${pos}%`, marginLeft: 8 }}>
            <div className="chart__tooltip-time">{agoLabel(ago)}</div>
            {series.map((s) => {
              const v = valueAt(s.data, hover, length);
              return (
                <div key={s.label} className="chart__tooltip-row">
                  <span>{s.label}</span>
                  <strong>{v == null ? t("n/a") : format(v)}</strong>
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

function Legend({ series }: { series: Series[] }) {
  return (
    <div className="chart__legend">
      {series.map((s) => (
        // The swatch color is data-driven (per series), hence the custom property.
        <span key={s.label} className="chart__legend-item" style={{ ["--series-color" as string]: s.color }}>
          {s.label}
        </span>
      ))}
    </div>
  );
}

interface AnalysisProps {
  title: string;
  live: Series[];
  format: (v: number) => string;
  max?: number;
  length: number;
  agoLabel: (n: number) => string;
  onClose: () => void;
}

/** Large copy of a chart in a dialog: a frozen snapshot to zoom into by dragging, with lowest/average/highest of what is shown. */
function Analysis({ title, live, format, max, length, agoLabel, onClose }: AnalysisProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const [snapshot, setSnapshot] = useState(() => live.map((s) => pad(s.data, length)));
  const [range, setRange] = useState<[number, number]>([0, length - 1]);
  useEffect(() => ref.current?.showModal(), []);

  const [from, to] = range;
  const zoomed = from > 0 || to < length - 1;
  const series = live.map((s, i) => ({ ...s, data: snapshot[i].slice(from, to + 1) }));
  const viewAgo = (n: number) => agoLabel(n + length - 1 - to);
  const refresh = () => {
    setSnapshot(live.map((s) => pad(s.data, length)));
    setRange([0, length - 1]);
  };

  return (
    // A click on the backdrop lands on the dialog element itself.
    <dialog ref={ref} className="chart-analysis" aria-labelledby="chart-analysis-title" onClose={onClose} onClick={(e) => e.target === e.currentTarget && ref.current?.close()}>
      <div className="chart-analysis__head">
        <h2 id="chart-analysis-title" className="chart-analysis__title">{title}</h2>
        <button type="button" className="button button--ghost" onClick={() => ref.current?.close()} aria-label={t("Close")}>
          <X className="button__icon" aria-hidden="true" />
        </button>
      </div>

      <p className="chart-analysis__hint">
        <MousePointerClick aria-hidden="true" />
        {zoomed ? t("Drag across a part again to zoom in further, or press Reset zoom to see everything.") : t("Click and drag across the part of the chart you want to see up close.")}
      </p>

      <div className="chart-analysis__toolbar">
        <button type="button" className="button button--secondary" disabled={!zoomed} onClick={() => setRange([0, length - 1])}>
          <ZoomOut className="button__icon" aria-hidden="true" /> {t("Reset zoom")}
        </button>
        <button type="button" className="button button--ghost" onClick={refresh} title={t("The chart is frozen while this window is open; this loads the newest data.")}>
          <RefreshCw className="button__icon" aria-hidden="true" /> {t("Latest data")}
        </button>
        <span className="chart-analysis__range">{t("Showing: {from} – {to}", { from: viewAgo(to - from), to: viewAgo(0) })}</span>
        <Legend series={series} />
      </div>

      <div className="chart chart--xl">
        <Plot
          series={series}
          format={format}
          max={max}
          length={to - from + 1}
          agoLabel={viewAgo}
          startLabel={viewAgo(to - from)}
          endLabel={viewAgo(0)}
          label={title}
          tooltip
          frozen
          onSelect={(a, b) => setRange([from + a, from + b])}
        />
      </div>

      <table className="chart-analysis__stats">
        <thead>
          <tr>
            <th scope="col">{t("In the shown part")}</th>
            <th scope="col">{t("Lowest")}</th>
            <th scope="col">{t("Average")}</th>
            <th scope="col">{t("Highest")}</th>
          </tr>
        </thead>
        <tbody>
          {series.map((s) => {
            const v = s.data.filter((x): x is number => x != null);
            const cell = (x: number | null) => (x == null ? "—" : format(x));
            return (
              <tr key={s.label}>
                <th scope="row">
                  <span className="chart__legend-item" style={{ ["--series-color" as string]: s.color }}>{s.label}</span>
                </th>
                <td>{cell(v.length ? Math.min(...v) : null)}</td>
                <td>{cell(v.length ? v.reduce((a, b) => a + b, 0) / v.length : null)}</td>
                <td>{cell(v.length ? Math.max(...v) : null)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </dialog>
  );
}

export function PerformanceChart({ title, name, series, format, max, size = "md", stale, length = HISTORY_LENGTH, startLabel, agoLabel = liveAgo }: Props) {
  const [analyzing, setAnalyzing] = useState(false);
  const open = () => setAnalyzing(true);

  return (
    <div className={`chart chart--${size}`}>
      {size !== "sm" && (
        <div className="chart__head">
          {title && <span className="chart__title">{title}</span>}
          <Legend series={series} />
          <button type="button" className="button button--ghost chart__open" onClick={open} title={t("Open this chart large, to zoom in and see lowest, average and highest values")}>
            <Maximize2 className="button__icon" aria-hidden="true" /> {t("Analyze")}
          </button>
        </div>
      )}
      <Plot
        series={series}
        format={format}
        max={max}
        length={length}
        agoLabel={agoLabel}
        startLabel={startLabel ?? `−${length}s`}
        endLabel={t("now")}
        stale={stale}
        label={`${title ?? t("History")}, ${startLabel ?? t("last {length} seconds", { length })}`}
        tooltip={size !== "sm"}
        onOpen={open}
      />
      {analyzing && (
        <Analysis
          title={title ?? name ?? series.map((s) => s.label).join(" · ")}
          live={series}
          format={format}
          max={max}
          length={length}
          agoLabel={agoLabel}
          onClose={() => setAnalyzing(false)}
        />
      )}
    </div>
  );
}
