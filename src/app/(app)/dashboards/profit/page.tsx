import { getCtx } from "@/lib/session";
import { executiveKpis, expenseByDepartment, monthlyProfit, topExpenses } from "@/domain/analytics";
import { incomeStatement } from "@/domain/reports";
import { formatMoney } from "@/domain/money";
import { BarList, ColumnChart, SERIES } from "@/components/charts";
import { Kpi, Panel, shortMonth } from "../kpi";

export default async function Profit({ searchParams }: { searchParams: Promise<{ dept?: string }> }) {
  const ctx = await getCtx();
  const k = await executiveKpis(ctx);
  const sp = await searchParams;
  const ids = k.elapsed.map((p) => p.id);
  const [pl, depts, top, is] = await Promise.all([monthlyProfit(ctx, ids), expenseByDepartment(ctx, k.fy.startDate, k.asOf), topExpenses(ctx, k.fy.startDate, k.asOf), incomeStatement(ctx, k.fy.startDate, k.asOf)]);
  const labels = k.elapsed.map((p) => shortMonth(p.name));
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 2xl:grid-cols-5">
        <Kpi label="Revenue" value={is.revenue.total} /><Kpi label="Cost of sales" value={is.cos.total} /><Kpi label="Gross profit" value={is.grossProfit} hint={k.grossMarginPct ? `${k.grossMarginPct}% margin` : undefined} />
        <Kpi label="Operating expenses" value={is.opex.total} /><Kpi label="Profit after tax" value={is.profitAfterTax} tone={Number(is.profitAfterTax) < 0 ? "bad" : undefined} />
      </div>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Panel title="Net profit by month" subtitle="Revenue less all expenses, other income and tax">
          <ColumnChart labels={labels} series={[{ name: "Net profit", values: pl.map((m) => Number(m.net)) }]} />
        </Panel>
        <Panel title="Cost of sales and operating expenses by month">
          <ColumnChart labels={labels} series={[{ name: "Cost of sales", values: pl.map((m) => Number(m.cos)) }, { name: "Operating expenses", values: pl.map((m) => Number(m.opex)), color: SERIES[1] }]} />
        </Panel>
        <Panel title="Department spending, year to date" subtitle="HR, Operations, Finance, Procurement and IT">
          <table className="table">
            <thead><tr><th>Department</th><th className="num">Cost of sales</th><th className="num">Operating</th><th className="num">Total</th><th className="num">Share</th></tr></thead>
            <tbody>{depts.map((d) => { const tot = depts.reduce((a, x) => a + Number(x.total), 0); return (
              <tr key={d.code} className={sp.dept === d.code ? "bg-brand-soft/50" : ""}><td><span className="code">{d.code}</span> {d.name}</td><td className="num">{formatMoney(d.cos, { blankZero: true })}</td><td className="num">{formatMoney(d.opex, { blankZero: true })}</td>
                <td className="num font-medium">{formatMoney(d.total)}</td><td className="num text-muted">{tot ? `${((Number(d.total) / tot) * 100).toFixed(0)}%` : "—"}</td></tr>); })}</tbody>
          </table>
        </Panel>
        <Panel title="Largest expense accounts, year to date">
          <BarList items={top.map((t) => ({ label: `${t.code} · ${t.name}`, value: Number(t.amt) }))} color={SERIES[1]} empty="No expenses posted yet." />
        </Panel>
      </div>
    </div>
  );
}
