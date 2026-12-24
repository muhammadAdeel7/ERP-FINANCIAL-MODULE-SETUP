import { AddMany } from "@/components/add-many";
import Link from "next/link";
import { desc, eq } from "drizzle-orm";
import { arReceipts, parties } from "@/db/schema";
import { getCtx } from "@/lib/session";
import { listAdvances } from "@/domain/ar/advances";
import { Badge, Card, Empty, Money, PageHeader, fmtDate } from "@/components/ui";

export default async function Receipts() {
  const ctx = await getCtx();
  const rows = await ctx.db.select({ r: arReceipts, c: parties.legalName }).from(arReceipts).innerJoin(parties, eq(parties.id, arReceipts.customerId))
    .where(eq(arReceipts.companyId, ctx.companyId)).orderBy(desc(arReceipts.receiptDate), desc(arReceipts.id));
  const left = new Map((await listAdvances(ctx)).map((a) => [a.r.id, a.left]));
  return (
    <>
      <PageHeader title="Customer receipts" subtitle="Cash received plus tax the customer withheld at source settles the invoice."
        actions={<><Link className="btn btn-primary" href="/ar/receipts/new">Record receipt</Link><AddMany kind="receipts" /></>} />
      <Card>{rows.length === 0 ? <Empty>No receipts yet.</Empty> : (
        <table className="table">
          <thead><tr><th>Number</th><th>Date</th><th>Customer</th><th>Instrument</th><th>WHT certificate</th><th className="num">Cash</th><th className="num">Income tax withheld</th><th className="num">Sales tax withheld</th><th className="num">On account</th></tr></thead>
          <tbody>{rows.map(({ r, c }) => (
            <tr key={r.id}><td><Link className="link code" href={`/ar/receipts/${r.id}`}>{r.number}</Link>{r.status === "cancelled" && <> <Badge tone="bad">reversed</Badge></>}</td><td>{fmtDate(r.receiptDate)}</td><td>{c}</td>
              <td className="code text-muted">{r.instrumentNo}</td><td className="code text-muted">{r.certificateNo ?? <span className="text-warn">awaited</span>}</td>
              <td className="num"><Money value={r.amountReceived} /></td><td className="num"><Money value={r.whtDeducted} blankZero /></td><td className="num"><Money value={r.stWithheld} blankZero /></td><td className="num"><Money value={left.get(r.id) ?? 0} blankZero /></td></tr>))}</tbody>
        </table>)}</Card>
    </>
  );
}
