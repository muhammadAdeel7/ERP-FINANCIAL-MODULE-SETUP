import { getCtx } from "@/lib/session";
import { segmentReport } from "@/domain/statements";
import { DateRange, reportDates } from "@/components/date-range";
import { Card, Field, Money, PageHeader } from "@/components/ui";

const TOTALS = ["grossProfit", "operatingProfit", "profitAfterTax"];
export default async function Segments({ searchParams }: { searchParams: Promise<{ from?: string; to?: string; by?: string }> }) {
  const sp = await searchParams, ctx = await getCtx(), { from, to } = await reportDates(ctx, sp), by = sp.by === "department" ? "department" : "location", s = await segmentReport(ctx, from, to, by);
  return (<>
    <PageHeader title="Results by segment" subtitle="Profit or loss side by side for each location or department (IFRS 8)." /><DateRange from={from} to={to}><Field label="Compare"><select name="by" className="select" defaultValue={by}><option value="location">Locations</option><option value="department">Departments</option></select></Field></DateRange>
    <Card><div className="overflow-x-auto"><table className="table"><thead><tr><th />{s.columns.map((c) => <th key={c} className="num">{c}</th>)}<th className="num">Company</th></tr></thead><tbody>{s.rows.map((r) => <tr key={r.key} className={TOTALS.includes(r.key) ? "font-semibold" : ""}><td>{r.label}</td>{r.values.map((v, i) => <td key={i} className="num"><Money value={v} /></td>)}<td className="num"><Money value={r.total} /></td></tr>)}</tbody></table></div></Card>
  </>);
}
