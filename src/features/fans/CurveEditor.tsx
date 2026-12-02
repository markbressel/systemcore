import { useRef, useState } from "react";
import { t } from "../../lib/i18n";
import { movePoint, speedAt, type Limits, type Point } from "./curve";

const W = 520;
const H = 240;
const PAD = { left: 40, right: 14, top: 14, bottom: 30 };

/** BIOS-style fan curve: drag the five points (or focus one and use the arrow keys). */
export function CurveEditor({ curve, limits, now, onChange }: { curve: Point[]; limits: Limits; now: number | null; onChange: (c: Point[]) => void }) {
  const svg = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const x = (temp: number) => PAD.left + ((temp - limits.minTemp) / (limits.maxTemp - limits.minTemp)) * (W - PAD.left - PAD.right);
  const y = (percent: number) => PAD.top + (1 - percent / 100) * (H - PAD.top - PAD.bottom);

  const toValues = (e: React.PointerEvent) => {
    const r = svg.current!.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    const py = ((e.clientY - r.top) / r.height) * H;
    return {
      temp: limits.minTemp + ((px - PAD.left) / (W - PAD.left - PAD.right)) * (limits.maxTemp - limits.minTemp),
      percent: (1 - (py - PAD.top) / (H - PAD.top - PAD.bottom)) * 100,
    };
  };

  const onKey = (i: number, e: React.KeyboardEvent) => {
    const step = e.shiftKey ? 5 : 1;
    const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] }[e.key];
    if (!d) return;
    e.preventDefault();
    onChange(movePoint(curve, i, curve[i].temp + d[0], curve[i].percent + d[1], limits));
  };

  const tempTicks: number[] = [];
  for (let v = Math.ceil(limits.minTemp / 10) * 10; v <= limits.maxTemp; v += 10) tempTicks.push(v);
  const line = curve.map((p) => `${x(p.temp)},${y(p.percent)}`).join(" ");
  const area = `${x(limits.minTemp)},${y(0)} ${x(limits.minTemp)},${y(curve[0].percent)} ${line} ${x(limits.maxTemp)},${y(curve[4].percent)} ${x(limits.maxTemp)},${y(0)}`;
  const nowTemp = now != null ? Math.min(limits.maxTemp, Math.max(limits.minTemp, now)) : null;

  return (
    <svg
      ref={svg}
      className="fan-curve"
      viewBox={`0 0 ${W} ${H}`}
      role="group"
      aria-label={t("Fan curve")}
      onPointerMove={(e) => {
        if (drag === null) return;
        const v = toValues(e);
        onChange(movePoint(curve, drag, v.temp, v.percent, limits));
      }}
      onPointerUp={() => setDrag(null)}
      onPointerLeave={() => setDrag(null)}
    >
      {[0, 20, 40, 60, 80, 100].map((p) => (
        <g key={`p${p}`}>
          <line className="fan-curve__grid" x1={PAD.left} x2={W - PAD.right} y1={y(p)} y2={y(p)} />
          <text className="fan-curve__axis" x={PAD.left - 6} y={y(p) + 4} textAnchor="end">
            {p}%
          </text>
        </g>
      ))}
      {tempTicks.map((v) => (
        <g key={`t${v}`}>
          <line className="fan-curve__grid" x1={x(v)} x2={x(v)} y1={PAD.top} y2={H - PAD.bottom} />
          <text className="fan-curve__axis" x={x(v)} y={H - PAD.bottom + 18} textAnchor="middle">
            {v}°
          </text>
        </g>
      ))}
      <polygon className="fan-curve__area" points={area} />
      <polyline className="fan-curve__line" points={line} />
      {nowTemp != null && (
        <g className="fan-curve__now">
          <line x1={x(nowTemp)} x2={x(nowTemp)} y1={PAD.top} y2={H - PAD.bottom} />
          <circle cx={x(nowTemp)} cy={y(speedAt(curve, nowTemp))} r={4} />
        </g>
      )}
      {curve.map((p, i) => (
        <g
          key={i}
          className={`fan-curve__point${drag === i ? " fan-curve__point--active" : ""}`}
          tabIndex={0}
          role="slider"
          aria-label={t("Point {n}: {temp} °C, {percent}%", { n: i + 1, temp: p.temp, percent: p.percent })}
          aria-valuenow={p.percent}
          aria-valuemin={limits.minPercent}
          aria-valuemax={limits.maxPercent}
          onPointerDown={(e) => {
            (e.target as Element).setPointerCapture?.(e.pointerId);
            setDrag(i);
          }}
          onKeyDown={(e) => onKey(i, e)}
        >
          <circle cx={x(p.temp)} cy={y(p.percent)} r={14} className="fan-curve__hit" />
          <circle cx={x(p.temp)} cy={y(p.percent)} r={6} />
          <text x={x(p.temp)} y={y(p.percent) - 12} textAnchor="middle" className="fan-curve__label">
            {p.temp}° · {p.percent}%
          </text>
        </g>
      ))}
    </svg>
  );
}
