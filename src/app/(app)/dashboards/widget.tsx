import Link from "next/link";
import { BarList, ColumnChart, LineChart } from "@/components/charts";
import { FIGURES, showValue, type Unit, type Widget } from "@/lib/board-fields";
import type { WidgetResult } from "@/domain/dashboards";
import { Panel, compactMoney } from "./kpi";

export const GRID = "grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-4";
export const SPAN = { small: "col-span-1", half: "col-span-2", full: "col-span-2 lg:col-span-4" } as const;
const TONE = { good: "text-good", bad: "text-bad", flat: "text-muted" } as const;
const short = (v: string | null, unit: Unit) => (v !== null && unit === "money" ? compactMoney(v) : showValue(v, unit));

/** One item of a dashboard, with its figures already worked out. */
export function WidgetCard({ widget: w, result: r, href }: { widget: Widget; result: WidgetResult; href?: string }) {
  const notes = r.notes.map((n) => <p key={n} className="mt-1 text-[11.5px] text-muted">{n}</p>);
  if (w.chart === "number") {
    const v = r.values[0][0], body = (
      <div className="card h-full min-w-0 px-4 py-3">
        <div className="text-[12px] font-medium text-muted">{r.title}</div>
        <div title={v !== null && r.unit === "money" ? `Rs ${showValue(v)}` : FIGURES[w.figures[0]].help} className={`mt-1 truncate text-[21px] font-semibold tabular-nums ${v !== null && Number(v) < 0 ? "text-bad" : "text-navy"}`}>{short(v, r.unit)}</div>
        {r.change && <div className={`mt-0.5 text-[12px] ${TONE[r.change.tone]}`} title={r.change.was}>{r.change.text}</div>}
        <div className="mt-0.5 text-[11.5px] text-muted">{r.dates}</div>{notes}
      </div>
    );
    return href ? <Link href={href} className="block h-full hover:opacity-90">{body}</Link> : body;
  }
  const n = (v: string | null) => (v === null ? null : Number(v)), series = r.figures.map((name, i) => ({ name, values: r.values[i].map(n) }));
  const nothing = r.values.every((x) => x.every((v) => v === null || Number(v) === 0));
  return (
    <Panel title={r.title} subtitle={r.dates} className="h-full min-w-0">
      {nothing ? <div className="py-8 text-center text-[13px] text-muted">Nothing for these dates.</div>
        : w.chart === "columns" ? <ColumnChart labels={r.labels} series={series} unit={r.unit} />
        : w.chart === "line" ? <LineChart labels={r.labels} series={series} unit={r.unit} />
        : w.chart === "bars" ? <BarList items={r.labels.flatMap((label, i) => (series[0].values[i] === null ? [] : [{ label, value: series[0].values[i] }]))} unit={r.unit} />
        : <div className="overflow-x-auto"><table className="table"><thead><tr><th></th>{r.figures.map((f) => <th key={f} className="num">{f}</th>)}</tr></thead>
            <tbody>{r.labels.map((l, i) => <tr key={`${i} ${l}`}><td>{l}</td>{r.values.map((v, k) => <td key={k} className="num">{showValue(v[i], r.unit)}</td>)}</tr>)}</tbody>
            {r.totals?.some((t) => t !== null) && <tfoot><tr className="font-semibold"><td>Total</td>{r.totals.map((t, k) => <td key={k} className="num">{t === null ? "" : showValue(t, r.unit)}</td>)}</tr></tfoot>}</table></div>}
      {notes}
    </Panel>
  );
}
