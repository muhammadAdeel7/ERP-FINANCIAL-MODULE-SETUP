import { getCtx } from "@/lib/session";
import { executiveKpis, expenseByDepartment, monthlyCashFlow, monthlyProfit } from "@/domain/analytics";
import { D } from "@/domain/money";
import { BarList, ColumnChart, LineChart, SERIES } from "@/components/charts";
import { Kpi, Panel, shortMonth } from "./kpi";

export default async function Executive() {
  const ctx = await getCtx();
  const k = await executiveKpis(ctx);
  const ids = k.elapsed.map((p) => p.id);
  const [pl, cf, depts] = await Promise.all([monthlyProfit(ctx, ids), monthlyCashFlow(ctx, ids), expenseByDepartment(ctx, k.fy.startDate, k.asOf)]);
  const labels = k.elapsed.map((p) => shortMonth(p.name));
  let running = D(0);
  const cumulative = pl.map((m) => (running = running.plus(m.net)).toNumber());
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Revenue, year to date" value={k.revenueYtd} hint={`This month ${Number(k.revenueMtd).toLocaleString("en-PK")}`} href="/reports/financials" />
        <Kpi label="Net profit, year to date" value={k.netProfitYtd} tone={D(k.netProfitYtd).lt(0) ? "bad" : undefined} hint={k.netMarginPct ? `${k.netMarginPct}% net margin` : undefined} href="/reports/financials" />
        <Kpi label="Gross margin" value={k.grossMarginPct ? `${k.grossMarginPct}%` : null} money={false} hint="Revenue less cost of sales" />
        <Kpi label="Cash and bank" value={k.cash} href="/cm/position" />
        <Kpi label="Receivables" value={k.ar} hint={k.dso ? `${k.dso} days sales outstanding` : undefined} href="/reports/aging?side=ar" />
        <Kpi label="Payables" value={k.ap} hint={k.dpo ? `${k.dpo} days payables outstanding` : undefined} href="/reports/aging?side=ap" />
        <Kpi label="Current ratio" value={k.currentRatio} money={false} hint="Current assets ÷ current liabilities" href="/reports/financials" />
        <Kpi label="Expenses, year to date" value={k.expensesYtd} hint="Cost of sales and operating" href="/dashboards/profit" />
      </div>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Panel title="Revenue and expenses by month" subtitle={`${k.fy.code}, posted entries`}>
          <ColumnChart labels={labels} series={[{ name: "Revenue", values: pl.map((m) => Number(m.revenue)) }, { name: "Expenses", values: pl.map((m) => Number(m.expenses)) }]} />
        </Panel>
        <Panel title="Cumulative net profit" subtitle="Running total from the start of the fiscal year">
          <LineChart labels={labels} series={[{ name: "Cumulative net profit", values: cumulative }]} />
        </Panel>
        <Panel title="Cash in and out by month" subtitle="Bank and cash accounts; transfers between own accounts excluded">
          <ColumnChart labels={labels} series={[{ name: "Money in", values: cf.map((m) => Number(m.inflow)), color: SERIES[2] }, { name: "Money out", values: cf.map((m) => Number(m.outflow)), color: SERIES[1] }]} />
        </Panel>
        <Panel title="Spending by department, year to date" subtitle="Cost of sales and operating expenses by department segment">
          <BarList items={depts.map((d) => ({ label: `${d.code === "—" ? "" : d.code + " · "}${d.name}`, value: Number(d.total) }))} empty="No expenses posted yet." />
        </Panel>
      </div>
    </div>
  );
}
