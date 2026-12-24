import { AddMany } from "@/components/add-many";
import Link from "next/link";
import { desc, eq } from "drizzle-orm";
import { apBills, parties } from "@/db/schema";
import { getCtx } from "@/lib/session";
import { Badge, Card, Empty, Money, PageHeader, Status, fmtDate } from "@/components/ui";
import { D } from "@/domain/money";

export default async function Bills() {
  const ctx = await getCtx();
  const rows = await ctx.db.select({ b: apBills, v: parties.legalName }).from(apBills).innerJoin(parties, eq(parties.id, apBills.vendorId))
    .where(eq(apBills.companyId, ctx.companyId)).orderBy(desc(apBills.billDate), desc(apBills.id)).limit(300);
  return (
    <>
      <PageHeader title="Vendor bills" subtitle="Input-tax creditability is decided at entry; withholding is calculated when you pay."
        actions={<><Link className="btn" href="/ap/payments/new">Pay vendors</Link><Link className="btn btn-primary" href="/ap/bills/new">Enter bill</Link><AddMany kind="bills" /></>} />
      <Card>{rows.length === 0 ? <Empty>No bills yet.</Empty> : (
        <table className="table">
          <thead><tr><th>Number</th><th>Date</th><th>Vendor</th><th>Supplier invoice</th><th>Status</th><th>Checks</th><th className="num">Total</th><th className="num">Open</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{rows.map(({ b, v }) => {
            const warns = (b.validationWarnings as string[] | null) ?? [];
            return (
              <tr key={b.id}>
                <td><Link className="link code" href={`/ap/bills/${b.id}`}>{b.number}</Link>{b.docType === "debit_note" && <span className="text-muted"> · debit note</span>}</td>
                <td className="whitespace-nowrap">{fmtDate(b.billDate)}</td><td>{v}</td><td className="code text-muted">{b.supplierInvoiceNo}</td>
                <td><Status value={b.status} /></td>
                <td>{warns.length ? <Badge tone="warn">{warns.length} warning{warns.length > 1 ? "s" : ""}</Badge> : <Badge tone="good">OK</Badge>}</td>
                <td className="num"><Money value={b.docType === "debit_note" ? D(b.total).neg().toFixed(2) : b.total} /></td>
                <td className="num">{b.status === "posted" && b.docType === "bill" && <Money value={D(b.total).minus(b.amountPaid).toFixed(2)} blankZero />}</td>
                <td className="text-right">{b.status === "draft" && <Link className="btn !py-0.5 !text-[12px]" href={`/ap/bills/${b.id}/edit`}>Edit</Link>}</td>
              </tr>);
          })}</tbody>
        </table>)}</Card>
    </>
  );
}
