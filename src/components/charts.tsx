"use client";
/**
 * Small dependency-free SVG charts for the dashboards.
 * Follows the house data-viz rules: categorical slots in fixed order (≤3 series), thin marks
 * (≤24px bars, 4px rounded data-ends, 2px lines, 2px surface gaps), one y-axis, recessive grid,
 * a legend for 2+ series, a hover tooltip, and a table view under every chart.
 */
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { formatMoney } from "@/domain/money";
import { showValue, type Unit } from "@/lib/board-fields";

export const SERIES = ["#257de0", "#f47230", "#00b894"] as const; // validated default slots 1–3
const GRID = "var(--color-line)", AXIS = "var(--color-muted)", INK = "var(--color-ink)", SURFACE = "var(--color-panel)"; // follow day and night

export type Series = { name: string; /** null where a figure has no meaning, such as a margin in a month without sales. */ values: (number | null)[]; color?: string };

const compact = (v: number) => {
  const a = Math.abs(v);
  const s = a >= 1e9 ? `${+(a / 1e9).toFixed(1)}B` : a >= 1e6 ? `${+(a / 1e6).toFixed(1)}M` : a >= 1e3 ? `${+(a / 1e3).toFixed(0)}K` : `${+a.toFixed(0)}`;
  return v < 0 ? `−${s}` : s;
};

function niceScale(min: number, max: number, ticks = 4) {
  const lo = Math.min(0, min), hi = Math.max(0, max);
  if (lo === hi) return { lo: 0, hi: 1, step: 0.25 };
  const raw = (hi - lo) / ticks;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw)!;
  return { lo: Math.floor(lo / step) * step, hi: Math.ceil(hi / step) * step, step };
}

function Legend({ series }: { series: Series[] }) {
  if (series.length < 2) return null;
  return (
    <div className="flex flex-wrap gap-4 px-1 pb-2 text-[12px] text-muted">
      {series.map((s, i) => <span key={s.name} className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm" style={{ background: s.color ?? SERIES[i] }} />{s.name}</span>)}
    </div>
  );
}

function DataTable({ labels, series, unit }: { labels: string[]; series: Series[]; unit: Unit }) {
  return (
    <details className="mt-1 text-[12.5px]">
      <summary className="cursor-pointer text-brand">Table view</summary>
      <div className="mt-2 max-h-64 overflow-auto rounded-lg border border-line">
        <table className="table"><thead><tr><th></th>{series.map((s) => <th key={s.name} className="num">{s.name}</th>)}</tr></thead>
          <tbody>{labels.map((l, i) => <tr key={l}><td>{l}</td>{series.map((s) => <td key={s.name} className="num">{showValue(s.values[i], unit)}</td>)}</tr>)}</tbody></table>
      </div>
    </details>
  );
}

/** Rounded data-end, square at the baseline. */
function barPath(x: number, w: number, y0: number, y1: number) {
  const h = Math.abs(y1 - y0);
  if (h < 0.5) return "";
  const r = Math.min(4, h, w / 2);
  if (y1 < y0) return `M${x},${y0}V${y1 + r}Q${x},${y1} ${x + r},${y1}H${x + w - r}Q${x + w},${y1} ${x + w},${y1 + r}V${y0}Z`;
  return `M${x},${y0}V${y1 - r}Q${x},${y1} ${x + r},${y1}H${x + w - r}Q${x + w},${y1} ${x + w},${y1 - r}V${y0}Z`;
}

/** Runs of neighbouring points, so a line breaks where a value is missing. */
const runs = (values: (number | null)[]) => values.reduce<[number, number][][]>((a, v, i) => { if (v === null) a.push([]); else a[a.length - 1].push([i, v]); return a; }, [[]]).filter((r) => r.length);

function Frame({ labels, series, height, kind, unit }: { labels: string[]; series: Series[]; height: number; kind: "column" | "line"; unit: Unit }) {
  const [hover, setHover] = useState<number | null>(null);
  const id = useId();
  // Draw at the container's real width so marks keep their pixel sizes (no stretched bars).
  const box = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(640);
  useEffect(() => {
    const el = box.current; if (!el) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el); return () => ro.disconnect();
  }, []);
  const H = height, L = 52, R = 12, T = 10, B = 26;
  const all = series.flatMap((s) => s.values).filter((v): v is number => v !== null);
  const tick = (v: number) => (unit === "percent" ? `${+v.toFixed(1)}%` : unit === "ratio" ? String(+v.toFixed(2)) : compact(v));
  const sc = useMemo(() => niceScale(Math.min(...all, 0), Math.max(...all, 0)), [all]);
  const y = (v: number) => T + (H - T - B) * (1 - (v - sc.lo) / (sc.hi - sc.lo));
  const band = (W - L - R) / Math.max(1, labels.length);
  const ticks: number[] = []; for (let v = sc.lo; v <= sc.hi + 1e-9; v += sc.step) ticks.push(v);
  const every = Math.max(1, Math.ceil((Math.max(...labels.map((l) => l.length), 1) * 6 + 6) / band)); // leave names out rather than overlap them
  const groupW = Math.min(band * 0.7, series.length * 24 + (series.length - 1) * 2);
  const barW = (groupW - (series.length - 1) * 2) / series.length;
  return (
    <div ref={box} className="relative" onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="block max-w-full" role="img" aria-labelledby={`${id}-t`}>
        <title id={`${id}-t`}>{`${series.map((s) => s.name).join(", ")} by ${labels.length} periods`}</title>
        {ticks.map((t) => <g key={t}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke={t === 0 ? "var(--color-edge)" : GRID} strokeWidth={1} />
          <text x={L - 8} y={y(t) + 4} textAnchor="end" fontSize="11" fill={AXIS}>{tick(t)}</text></g>)}
        {labels.map((l, i) => i % every === 0 && <text key={l} x={L + band * i + band / 2} y={H - 8} textAnchor="middle" fontSize="11" fill={AXIS}>{l}</text>)}
        {hover !== null && <rect x={L + band * hover} y={T} width={band} height={H - T - B} fill="var(--color-navy)" opacity={0.06} />}
        {kind === "column" && series.map((s, si) => s.values.map((v, i) => (
          <path key={`${si}-${i}`} d={barPath(L + band * i + (band - groupW) / 2 + si * (barW + 2), barW, y(0), y(v ?? 0))} fill={s.color ?? SERIES[si]} />)))}
        {kind === "line" && series.map((s, si) => (
          <g key={s.name}>
            {runs(s.values).map((r) => r.length === 1 ? <circle key={r[0][0]} cx={L + band * r[0][0] + band / 2} cy={y(r[0][1])} r={3.5} fill={s.color ?? SERIES[si]} />
              : <polyline key={r[0][0]} fill="none" stroke={s.color ?? SERIES[si]} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" points={r.map(([i, v]) => `${L + band * i + band / 2},${y(v)}`).join(" ")} />)}
            {hover !== null && s.values[hover] != null && <circle cx={L + band * hover + band / 2} cy={y(s.values[hover] ?? 0)} r={4.5} fill={s.color ?? SERIES[si]} stroke={SURFACE} strokeWidth={2} />}
          </g>))}
        {kind === "line" && hover !== null && <line x1={L + band * hover + band / 2} x2={L + band * hover + band / 2} y1={T} y2={H - B} stroke={AXIS} strokeWidth={1} strokeDasharray="3 3" />}
        {labels.map((l, i) => <rect key={l} x={L + band * i} y={T} width={band} height={H - T - B} fill="transparent" onMouseEnter={() => setHover(i)} onFocus={() => setHover(i)} tabIndex={0} aria-label={`${l}: ${series.map((s) => `${s.name} ${showValue(s.values[i], unit)}`).join(", ")}`} />)}
      </svg>
      {hover !== null && (
        <div className="pointer-events-none absolute top-1 z-10 min-w-[170px] rounded-lg border border-line bg-panel px-3 py-2 text-[12px] shadow-md"
          style={{ left: `${Math.min(70, Math.max(0, ((L + band * hover + band / 2) / W) * 100 - 10))}%` }}>
          <div className="mb-1 font-semibold" style={{ color: INK }}>{labels[hover]}</div>
          {series.map((s, si) => <div key={s.name} className="flex items-center justify-between gap-4"><span className="flex items-center gap-1.5 text-muted"><span className="h-2 w-2 rounded-sm" style={{ background: s.color ?? SERIES[si] }} />{s.name}</span><span className="num" style={{ color: INK }}>{showValue(s.values[hover], unit)}</span></div>)}
        </div>
      )}
    </div>
  );
}

export function ColumnChart({ labels, series, height = 230, unit = "money" }: { labels: string[]; series: Series[]; height?: number; unit?: Unit }) {
  return <div><Legend series={series} /><Frame labels={labels} series={series} height={height} kind="column" unit={unit} /><DataTable labels={labels} series={series} unit={unit} /></div>;
}

export function LineChart({ labels, series, height = 230, unit = "money" }: { labels: string[]; series: Series[]; height?: number; unit?: Unit }) {
  return <div><Legend series={series} /><Frame labels={labels} series={series} height={height} kind="line" unit={unit} /><DataTable labels={labels} series={series} unit={unit} /></div>;
}

/** Horizontal bars for one measure across categories, value labelled at the end. */
export function BarList({ items, color = SERIES[0], empty = "No data yet.", unit = "money" }: { items: { label: string; value: number; note?: ReactNode }[]; color?: string; empty?: string; unit?: Unit }) {
  const [hover, setHover] = useState<number | null>(null);
  if (!items.length || items.every((i) => i.value === 0)) return <div className="py-6 text-center text-[13px] text-muted">{empty}</div>;
  const max = Math.max(...items.map((i) => Math.abs(i.value)), 1);
  return (
    <ul className="space-y-2.5">
      {items.map((it, i) => (
        <li key={`${i} ${it.label}`} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} className="text-[12.5px]">
          <div className="mb-1 flex justify-between gap-3"><span className={hover === i ? "font-medium text-navy" : "text-ink"}>{it.label}</span><span className="num font-medium">{showValue(it.value, unit)}</span></div>
          <div className="h-2 w-full rounded-full bg-hover">
            <div className="h-2 rounded-full" style={{ width: `${Math.max(1.5, (Math.abs(it.value) / max) * 100)}%`, background: color, opacity: hover === null || hover === i ? 1 : 0.55 }} />
          </div>
          {it.note && <div className="mt-0.5 text-[11.5px] text-muted">{it.note}</div>}
        </li>
      ))}
    </ul>
  );
}

/** One thin segmented bar showing parts of a whole (≤3 parts), legend with values below. */
export function ShareBar({ parts }: { parts: { label: string; value: number }[] }) {
  const total = parts.reduce((a, p) => a + Math.max(0, p.value), 0);
  if (!total) return <div className="py-4 text-center text-[13px] text-muted">No data yet.</div>;
  return (
    <div>
      <div className="flex h-2 w-full gap-[2px] overflow-hidden rounded-full">
        {parts.filter((p) => p.value > 0).map((p, i) => <div key={p.label} style={{ width: `${(p.value / total) * 100}%`, background: SERIES[i] }} title={`${p.label}: ${formatMoney(p.value)}`} />)}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-[12px]">
        {parts.map((p, i) => <span key={p.label} className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm" style={{ background: SERIES[i] }} /><span className="text-muted">{p.label}</span> <span className="num font-medium">{formatMoney(p.value)}</span> <span className="text-muted">({((p.value / total) * 100).toFixed(0)}%)</span></span>)}
      </div>
    </div>
  );
}
