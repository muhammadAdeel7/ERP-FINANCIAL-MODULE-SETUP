import Link from "next/link";
import { getCtx } from "@/lib/session";
import { chequeRegister } from "@/domain/cm/treasury";
import { DateRange, reportDates } from "@/components/date-range";
import { Tbl } from "@/components/kit";
import { Badge, Card, Money, PageHeader, fmtDate } from "@/components/ui";

export default async function Cheques({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  const ctx = await getCtx(), d = await reportDates(ctx, await searchParams), rows = await chequeRegister(ctx, d.from, d.to);
  return (<>
    <PageHeader title="Cheque and instrument register" subtitle="Cheques and transfers given and received, and whether the bank has shown them yet." actions={<Link className="btn" href="/registers/cheque-books">Cheque books</Link>} /><DateRange {...d} />
    <Card><Tbl head={["Date", "Cheque or reference", "Way", "Document", "Party", "Bank", "State", "#Amount"]} empty="Nothing in these dates." rows={rows.map((r) => [fmtDate(r.date), r.instrument ?? "—", r.way, <Link key="l" className="link code" href={r.way === "Paid" ? `/ap/payments/${r.id}` : `/ar/receipts/${r.id}`}>{r.number}</Link>, r.party, r.bank, <Badge key="s" tone={r.state === "cleared" ? "good" : r.state === "reversed" ? "bad" : "warn"}>{r.state}</Badge>, <Money key="m" value={r.amount} />])} /></Card>
  </>);
}
