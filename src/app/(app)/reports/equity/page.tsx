import { getCtx } from "@/lib/session";
import { changesInEquity } from "@/domain/statements";
import { DateRange, reportDates } from "@/components/date-range";
import { Card, Money, PageHeader } from "@/components/ui";

export default async function Equity({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const ctx = await getCtx(), { from, to } = await reportDates(ctx, await searchParams), e = await changesInEquity(ctx, from, to);
  return (<>
    <PageHeader title="Changes in equity" subtitle="How the owners' share of the business moved (IAS 1)." /><DateRange from={from} to={to} />
    <Card><table className="table"><thead><tr><th>Account</th><th className="num">At start</th><th className="num">Profit for the period</th><th className="num">Capital, dividends and transfers</th><th className="num">At end</th></tr></thead><tbody>{e.rows.map((r) => <tr key={r.code}><td><span className="code text-muted">{r.code}</span> {r.name}</td><td className="num"><Money value={r.opening} /></td><td className="num"><Money value={r.profit} blankZero /></td><td className="num"><Money value={r.movement} blankZero /></td><td className="num"><Money value={r.closing} /></td></tr>)}</tbody>
      <tfoot><tr><td>Total equity</td><td className="num"><Money value={e.totals.opening} /></td><td className="num"><Money value={e.totals.profit} /></td><td className="num"><Money value={e.totals.movement} /></td><td className="num"><Money value={e.totals.closing} /></td></tr></tfoot></table></Card>
  </>);
}
