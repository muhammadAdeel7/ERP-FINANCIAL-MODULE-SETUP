import Link from "next/link";
import { getCtx } from "@/lib/session";
import { aging } from "@/domain/reports";
import { Card, Empty, Money, PageHeader, fmtDate } from "@/components/ui";

export default async function Aging({ searchParams }: { searchParams: Promise<{ side?: string; asOf?: string }> }) {
  const sp = await searchParams;
  const side = sp.side === "ap" ? "ap" : "ar";
  const asOf = sp.asOf ?? new Date().toISOString().slice(0, 10);
  const ctx = await getCtx();
  const a = await aging(ctx, side, asOf);
  return (<>
    <PageHeader title={side === "ar" ? "Receivables aging" : "Payables aging"} subtitle={`Open items by days past due, as of ${fmtDate(asOf)}.`} />
    <div className="mb-4 flex flex-wrap gap-2">
      <Link href={`?side=ar&asOf=${asOf}`} className={`btn ${side === "ar" ? "!border-brand !text-brand" : ""}`}>Receivables</Link>
      <Link href={`?side=ap&asOf=${asOf}`} className={`btn ${side === "ap" ? "!border-brand !text-brand" : ""}`}>Payables</Link>
      <form className="flex gap-2 md:ml-auto"><input type="hidden" name="side" value={side} /><input type="date" name="asOf" defaultValue={asOf} className="input" /><button className="btn">As of</button></form>
    </div>
    <Card title="By party" className="mb-4">{a.parties.length === 0 ? <Empty>Nothing outstanding.</Empty> : (
      <table className="table"><thead><tr><th>{side === "ar" ? "Customer" : "Vendor"}</th>{a.buckets.map((b) => <th key={b} className="num">{b === "current" ? "Not due" : `${b} days`}</th>)}<th className="num">Total</th></tr></thead>
        <tbody>{a.parties.map((p) => <tr key={p.party}><td>{p.party}</td>{a.buckets.map((b) => <td key={b} className="num"><Money value={p.buckets[b]} blankZero /></td>)}<td className="num font-medium"><Money value={p.total} /></td></tr>)}</tbody>
        <tfoot><tr><td>Total</td>{a.buckets.map((b) => <td key={b} className="num"><Money value={a.totals[b]} /></td>)}<td className="num"><Money value={a.total} /></td></tr></tfoot></table>)}</Card>
    {a.items.length > 0 && <Card title="Open items"><table className="table"><thead><tr><th>Document</th><th>Party</th><th>Date</th><th>Due</th><th className="num">Days overdue</th><th className="num">Open</th></tr></thead>
      <tbody>{a.items.map((i) => <tr key={i.id}><td><Link className="link code" href={`/${side === "ar" ? "ar/invoices" : "ap/bills"}/${i.id}`}>{i.number}</Link></td><td>{i.party}</td><td>{fmtDate(i.date)}</td><td>{fmtDate(i.due)}</td><td className="num">{i.daysOverdue || ""}</td><td className="num"><Money value={i.open} /></td></tr>)}</tbody></table></Card>}
  </>);
}
