import { getCtx } from "@/lib/session";
import { fiscalContext, taxTrend } from "@/domain/analytics";
import { sum } from "@/domain/money";
import { ColumnChart, SERIES } from "@/components/charts";
import { formatMoney } from "@/domain/money";
import { Kpi, Panel, shortMonth } from "../kpi";

export default async function Tax() {
  const ctx = await getCtx();
  const fc = await fiscalContext(ctx);
  const ids = fc.elapsed.map((p) => p.id);
  const t = await taxTrend(ctx, ids);
  const labels = fc.elapsed.map((p) => shortMonth(p.name));
  const byUs = t.wht.filter((w) => w.direction === "deducted_by_us"), fromUs = t.wht.filter((w) => w.direction === "deducted_from_us");
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label="Output tax, year to date" value={sum(t.trend.map((x) => x.output)).toFixed(2)} hint="Sales tax, provincial services tax, further tax" href="/tax/returns" />
        <Kpi label="Input tax claimed, year to date" value={sum(t.trend.map((x) => x.input)).toFixed(2)} href="/tax/returns" />
        <Kpi label="Withholding not yet deposited" value={sum(byUs.map((w) => w.outstanding)).toFixed(2)} tone={sum(byUs.map((w) => w.outstanding)).gt(0) ? "bad" : undefined} href="/tax/withholding" />
        <Kpi label="Tax withheld by customers (credit)" value={sum(fromUs.map((w) => w.total)).toFixed(2)} hint="Adjustable against income tax" href="/tax/withholding" />
      </div>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Panel title="Output and input tax by month" subtitle="All authorities (FBR and provinces); before monthly settlement">
          <ColumnChart labels={labels} series={[{ name: "Output tax", values: t.trend.map((x) => Number(x.output)) }, { name: "Input tax", values: t.trend.map((x) => Number(x.input)), color: SERIES[2] }]} />
        </Panel>
        <Panel title="Withholding by section" subtitle="Deducted by us from suppliers, and how much is still to be deposited">
          {byUs.length === 0 ? <div className="py-6 text-center text-[13px] text-muted">No withholding yet.</div> : (
            <table className="table"><thead><tr><th>Section</th><th className="num">Deducted</th><th className="num">Not yet deposited</th></tr></thead>
              <tbody>{byUs.map((w) => <tr key={w.section}><td>{w.section}</td><td className="num">{formatMoney(w.total)}</td><td className={`num ${Number(w.outstanding) > 0 ? "text-bad" : ""}`}>{formatMoney(w.outstanding, { blankZero: true })}</td></tr>)}</tbody></table>)}
        </Panel>
      </div>
    </div>
  );
}
