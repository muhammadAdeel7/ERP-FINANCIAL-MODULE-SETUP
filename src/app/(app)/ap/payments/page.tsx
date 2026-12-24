import { AddMany } from "@/components/add-many";
import Link from "next/link";
import { desc, eq } from "drizzle-orm";
import { apPayments, parties } from "@/db/schema";
import { getCtx } from "@/lib/session";
import { Card, Empty, Money, PageHeader, Status, fmtDate } from "@/components/ui";

export default async function Payments() {
  const ctx = await getCtx();
  const rows = await ctx.db.select({ p: apPayments, v: parties.legalName }).from(apPayments).innerJoin(parties, eq(parties.id, apPayments.vendorId))
    .where(eq(apPayments.companyId, ctx.companyId)).orderBy(desc(apPayments.paymentDate), desc(apPayments.id));
  return (
    <>
      <PageHeader title="Vendor payments" subtitle="Prepared by one person, approved by another (maker-checker), then posted."
        actions={<><Link className="btn btn-primary" href="/ap/payments/new">Pay vendors</Link><AddMany kind="payments" /></>} />
      <Card>{rows.length === 0 ? <Empty>No payments yet.</Empty> : (
        <table className="table">
          <thead><tr><th>Number</th><th>Date</th><th>Vendor</th><th>Instrument</th><th>Status</th><th className="num">Payable settled</th><th className="num">Tax withheld</th><th className="num">Paid from bank</th></tr></thead>
          <tbody>{rows.map(({ p, v }) => <tr key={p.id}><td><Link className="link code" href={`/ap/payments/${p.id}`}>{p.number}</Link></td><td>{fmtDate(p.paymentDate)}</td><td>{v}</td><td className="code text-muted">{p.instrumentNo}</td>
            <td><Status value={p.status} /></td><td className="num"><Money value={p.grossAmount} /></td><td className="num"><Money value={p.whtAmount} blankZero /></td><td className="num"><Money value={p.netAmount} /></td></tr>)}</tbody>
        </table>)}</Card>
    </>
  );
}
