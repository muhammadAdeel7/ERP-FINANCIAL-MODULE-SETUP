import Link from "next/link";
import { getCtx } from "@/lib/session";
import { AGE_BUCKETS, itemMargin, stockAge } from "@/domain/inv/reports";
import { D, sum } from "@/domain/money";
import { DateRange, reportDates } from "@/components/date-range";
import { Card, EmptyRow, Money, PageHeader, fmtDate } from "@/components/ui";

export default async function StockReports({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const ctx = await getCtx(), { from, to } = await reportDates(ctx, await searchParams), [ages, margin] = await Promise.all([stockAge(ctx, to), itemMargin(ctx, from, to)]);
  const sales = sum(margin.map((r) => r.sales)), cost = sum(margin.map((r) => r.cost)), profit = sales.minus(cost);
  return (<>
    <PageHeader title="Stock age and profit by item" subtitle="Which goods earn, and which have been sitting too long. Sales made before an item was kept in stock are left out, because their cost was not recorded." />
    <DateRange from={from} to={to} />
    <Card title="Profit by item" className="mb-4"><div className="overflow-x-auto"><table className="table"><thead><tr><th>Item</th><th className="num">Sold</th><th className="num">Sales before tax</th><th className="num">Cost</th><th className="num">Gross profit</th><th className="num">Margin</th></tr></thead>
      <tbody>{margin.length === 0 && <EmptyRow cols={6}>Nothing kept in stock was sold in these dates.</EmptyRow>}{margin.map((r) => <tr key={r.item.id}><td><Link className="link" href={`/items/${r.item.id}`}>{r.item.code} · {r.item.name}</Link></td><td className="num">{r.qty}</td><td className="num"><Money value={r.sales} /></td><td className="num"><Money value={r.cost} /></td><td className="num"><Money value={r.margin} /></td><td className="num">{r.pct ? `${r.pct}%` : "—"}</td></tr>)}
        {margin.length > 0 && <tr className="font-semibold"><td colSpan={2}>Total</td><td className="num"><Money value={sales.toFixed(2)} /></td><td className="num"><Money value={cost.toFixed(2)} /></td><td className="num"><Money value={profit.toFixed(2)} /></td><td className="num">{sales.gt(0) ? `${profit.div(sales).times(100).toFixed(1)}%` : "—"}</td></tr>}</tbody></table></div></Card>
    <Card title={`Age of stock on ${fmtDate(to)}`}><div className="overflow-x-auto"><table className="table"><thead><tr><th>Item</th><th className="num">Quantity</th>{AGE_BUCKETS.map((b) => <th key={b} className="num">{b}</th>)}<th className="num">Value</th><th>Last sold</th></tr></thead>
      <tbody>{ages.length === 0 && <EmptyRow cols={8}>No stock is held.</EmptyRow>}{ages.map((r) => <tr key={r.item.id}><td><Link className="link" href={`/items/${r.item.id}`}>{r.item.code} · {r.item.name}</Link></td><td className="num">{r.qty}</td>{r.buckets.map((b, i) => <td key={i} className={`num ${i === 3 && D(b).gt(0) ? "text-warn" : ""}`}><Money value={b} blankZero /></td>)}<td className="num"><Money value={r.value} /></td><td>{r.lastSale ? `${fmtDate(r.lastSale)} (${r.idleDays} days ago)` : "Never"}</td></tr>)}</tbody></table></div></Card>
  </>);
}
