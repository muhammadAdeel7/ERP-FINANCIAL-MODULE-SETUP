import { AddMany } from "@/components/add-many";
import Link from "next/link";
import { and, desc, eq } from "drizzle-orm";
import { arInvoices, parties } from "@/db/schema";
import { getCtx } from "@/lib/session";
import { Card, Empty, Money, PageHeader, Status, fmtDate } from "@/components/ui";
import { D } from "@/domain/money";

const LABEL = { invoice: "Invoice", credit_note: "Credit note", debit_note: "Debit note" } as const;

export default async function Invoices() {
  const ctx = await getCtx();
  const rows = await ctx.db.select({ i: arInvoices, c: parties.legalName }).from(arInvoices).innerJoin(parties, eq(parties.id, arInvoices.customerId))
    .where(and(eq(arInvoices.companyId, ctx.companyId))).orderBy(desc(arInvoices.invoiceDate), desc(arInvoices.id)).limit(300);
  return (
    <>
      <PageHeader title="Invoices and notes" subtitle="Posted invoices are never edited. Corrections are credit or debit notes against the original."
        actions={<><Link className="btn" href="/ar/receipts/new">Record receipt</Link><Link className="btn btn-primary" href="/ar/invoices/new">New invoice</Link><AddMany kind="invoices" /></>} />
      <Card>
        {rows.length === 0 ? <Empty>No invoices yet.</Empty> : (
          <table className="table">
            <thead><tr><th>Number</th><th>Type</th><th>Date</th><th>Customer</th><th>Status</th><th>FBR e-invoice</th><th className="num">Total</th><th className="num">Open</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>{rows.map(({ i, c }) => (
              <tr key={i.id}>
                <td><Link className="link code" href={`/ar/invoices/${i.id}`}>{i.number}</Link></td>
                <td>{LABEL[i.docType]}{i.txnType !== "sale" && <span className="text-muted"> · {i.txnType}</span>}</td>
                <td className="whitespace-nowrap">{fmtDate(i.invoiceDate)}</td>
                <td>{c}</td>
                <td><Status value={i.status} /></td>
                <td>{i.status === "posted" ? <><Status value={i.einvoiceStatus} /> {i.fbrInvoiceNo && <span className="code text-muted">{i.fbrInvoiceNo}</span>}</> : null}</td>
                <td className="num"><Money value={i.docType === "credit_note" ? D(i.total).neg().toFixed(2) : i.total} /></td>
                <td className="num">{i.docType !== "credit_note" && i.status === "posted" && <Money value={D(i.total).minus(i.amountPaid).toFixed(2)} blankZero />}</td>
                <td className="text-right">{i.status === "draft" && <Link className="btn !py-0.5 !text-[12px]" href={`/ar/invoices/${i.id}/edit`}>Edit</Link>}</td>
              </tr>))}</tbody>
          </table>)}
      </Card>
    </>
  );
}
