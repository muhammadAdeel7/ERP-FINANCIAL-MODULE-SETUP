import { getCtx } from "@/lib/session";
import { ratios } from "@/domain/statements";
import { formatMoney } from "@/domain/money";
import { DateRange, reportDates } from "@/components/date-range";
import { Card, PageHeader } from "@/components/ui";

const show = (v: string | null, unit: string) => (v == null ? "Not available" : unit === "Rs" ? `Rs ${formatMoney(v)}` : unit === "%" ? `${v}%` : unit === "x" ? `${v} times` : `${v} days`);
export default async function Ratios({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const ctx = await getCtx(), { from, to } = await reportDates(ctx, await searchParams), groups = await ratios(ctx, from, to);
  return (<>
    <PageHeader title="Financial ratios" subtitle="Worked out from the posted ledger for the dates chosen." /><DateRange from={from} to={to} />
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">{groups.map((g) => <Card key={g.title} title={g.title}><table className="table"><tbody>{g.rows.map((r) => <tr key={r.label}><td>{r.label}<div className="text-[12px] text-muted">{r.how}</div></td><td className={`num whitespace-nowrap ${r.value == null ? "text-muted" : "font-medium"}`}>{show(r.value, r.unit)}</td></tr>)}</tbody></table></Card>)}</div>
  </>);
}
