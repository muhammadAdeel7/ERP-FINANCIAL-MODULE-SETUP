import Link from "next/link";
import { getCtx } from "@/lib/session";
import { controlChecks } from "@/domain/controls";
import { DateRange, reportDates } from "@/components/date-range";
import { Stats, Tbl } from "@/components/kit";
import { Card, Money, PageHeader, Stat, fmtDate } from "@/components/ui";

export default async function Checks({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const ctx = await getCtx(), d = await reportDates(ctx, await searchParams), rows = await controlChecks(ctx, d.from, d.to), kinds = [...new Set(rows.map((r) => r.check))];
  return (<>
    <PageHeader title="Control checks" subtitle="Manual journals and payments worth a second look. Being listed is a question, not proof that anything is wrong." actions={<Link className="btn" href="/registers/exceptions">Record an exception</Link>} /><DateRange {...d} />
    {kinds.length > 0 && <Stats>{kinds.map((k) => <Stat key={k} label={k} value={rows.filter((r) => r.check === k).length} />)}</Stats>}
    <Card><Tbl head={["Document", "Date", "Check", "Why", "Entered by", "#Amount"]} empty="Nothing unusual in these dates." rows={rows.map((r) => [<Link key="l" className="link code" href={r.href}>{r.number}</Link>, fmtDate(r.date), r.check, r.why, r.by, <Money key="m" value={r.amount} />])} /></Card>
  </>);
}
