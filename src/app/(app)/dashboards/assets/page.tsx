import { getCtx } from "@/lib/session";
import { assetAnalytics, fiscalContext } from "@/domain/analytics";
import { formatMoney, sum } from "@/domain/money";
import { BarList, ColumnChart } from "@/components/charts";
import { Kpi, Panel, shortMonth } from "../kpi";

export default async function Assets() {
  const ctx = await getCtx();
  const fc = await fiscalContext(ctx);
  const ids = fc.elapsed.map((p) => p.id);
  const a = await assetAnalytics(ctx, ids);
  const labels = fc.elapsed.map((p) => shortMonth(p.name));
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label="Assets in use" value={String(a.categories.reduce((x, c) => x + c.n, 0))} money={false} href="/fa/assets" />
        <Kpi label="Cost" value={sum(a.categories.map((c) => c.cost)).toFixed(2)} href="/fa/register" />
        <Kpi label="Net book value" value={sum(a.categories.map((c) => c.nbv)).toFixed(2)} href="/fa/register" />
        <Kpi label="Depreciation, year to date" value={sum(a.monthly.map((m) => m.amount)).toFixed(2)} href="/fa/depreciation" />
      </div>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Panel title="Depreciation by month"><ColumnChart labels={labels} series={[{ name: "Depreciation", values: a.monthly.map((m) => Number(m.amount)) }]} /></Panel>
        <Panel title="Net book value by category"><BarList items={a.categories.map((c) => ({ label: `${c.code} · ${c.name}`, value: Number(c.nbv), note: `${c.n} asset(s), cost ${formatMoney(c.cost)}` }))} empty="No assets in the register yet." /></Panel>
      </div>
    </div>
  );
}
