import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { arAdvanceUses, arInvoices, arReceiptAllocations, arReceipts, parties } from "@/db/schema";
import { getCtx } from "@/lib/session";
import { formLookups, today } from "@/lib/lookups";
import { can } from "@/domain/core/permissions";
import { D, formatMoney } from "@/domain/money";
import { listAdvances } from "@/domain/ar/advances";
import { applyAdvanceAction, refundAdvanceAction, undoReceiptAction } from "@/app/module-actions";
import { RecordHistory } from "@/components/history";
import { FormCard, Inp, Sel, Stats, Tbl, opts } from "@/components/kit";
import { Card, Money, PageHeader, Stat, Status, fmtDate } from "@/components/ui";

export default async function Receipt({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await getCtx(), id = Number((await params).id) || 0, now = today(), [x] = await ctx.db.select({ r: arReceipts, customer: parties.legalName }).from(arReceipts).innerJoin(parties, eq(parties.id, arReceipts.customerId)).where(and(eq(arReceipts.id, id), eq(arReceipts.companyId, ctx.companyId))); if (!x) notFound(); const { r } = x;
  const [settled, uses, advances, lk, open] = await Promise.all([ctx.db.select({ a: arReceiptAllocations, number: arInvoices.number }).from(arReceiptAllocations).innerJoin(arInvoices, eq(arInvoices.id, arReceiptAllocations.invoiceId)).where(eq(arReceiptAllocations.receiptId, id)), ctx.db.select({ u: arAdvanceUses, number: arInvoices.number }).from(arAdvanceUses).leftJoin(arInvoices, eq(arInvoices.id, arAdvanceUses.invoiceId)).where(eq(arAdvanceUses.receiptId, id)).orderBy(asc(arAdvanceUses.id)), listAdvances(ctx, r.customerId), formLookups(ctx),
    ctx.db.select().from(arInvoices).where(and(eq(arInvoices.companyId, ctx.companyId), eq(arInvoices.customerId, r.customerId), eq(arInvoices.status, "posted"), inArray(arInvoices.docType, ["invoice", "debit_note"]), sql`${arInvoices.total} > ${arInvoices.amountPaid}`)).orderBy(asc(arInvoices.dueDate))]);
  const left = advances.find((a) => a.r.id === id)?.left ?? "0", has = D(left).gt(0), key = String(uses.length);
  return (<>
    <PageHeader title={`Receipt ${r.number}`} subtitle={<>{x.customer} · {fmtDate(r.receiptDate)} · <Status value={r.status === "cancelled" ? "reversed" : r.status} /></>} actions={<><Link className="btn" href="/ar/receipts">All receipts</Link><Link className="btn" href={`/print/receipt/${id}`} target="_blank">Print / PDF</Link>{r.journalId && <Link className="btn" href={`/gl/journals/${r.journalId}`}>View posting</Link>}</>} />
    <Stats><Stat label="Cash received" value={<Money value={r.amountReceived} />} /><Stat label="Income tax withheld" value={<Money value={r.whtDeducted} />} /><Stat label="Sales tax withheld" value={<Money value={r.stWithheld} />} /><Stat label="Still on account" value={<Money value={left} />} hint="Advance not yet used" /></Stats>
    <Card title="Used for"><Tbl head={["Date", "What", "#Amount", ""]} empty="All of it is held on account." rows={[...settled.map(({ a, number }) => [fmtDate(r.receiptDate), <Link key="l" className="link" href={`/ar/invoices/${a.invoiceId}`}>{number}</Link>, <Money key="m" value={a.amount} />, ""]), ...uses.map(({ u, number }) => [fmtDate(u.useDate), u.kind === "refund" ? "Refunded" : <Link key="l" className="link" href={`/ar/invoices/${u.invoiceId}`}>{number}</Link>, <Money key="m" value={u.amount} />, u.journalId ? <Link key="j" className="link" href={`/gl/journals/${u.journalId}`}>Entry</Link> : ""])]} /></Card>
    {r.status === "posted" && has && can(ctx, "ar.post") && <FormCard id={`a${key}`} title="Apply to an invoice" action={applyAdvanceAction.bind(null, id)} submit="Apply and post"><Sel name="invoiceId" label="Invoice" required className="md:col-span-2" options={open.map((i) => ({ value: i.id, label: `${i.number}, Rs ${formatMoney(D(i.total).minus(i.amountPaid).toFixed(2))} due ${fmtDate(i.dueDate)}` }))} /><Inp name="date" label="Date" type="date" value={now} required /><Inp name="amount" label="Amount" type="amount" value={D(left).toFixed(2)} required /></FormCard>}
    {r.status === "posted" && has && can(ctx, "payment.approve") && r.createdBy !== ctx.userId && <FormCard id={`f${key}`} title="Refund to the customer" action={refundAdvanceAction.bind(null, id)} submit="Refund and post"><Inp name="date" label="Date" type="date" value={now} required /><Inp name="amount" label="Amount" type="amount" value={D(left).toFixed(2)} required /><Sel name="bankAccountId" label="Paid from" required options={opts(lk.banks)} /><Inp name="reason" label="Reason" required /></FormCard>}
    {r.status === "posted" && !uses.length && can(ctx, "ar.post") && <FormCard title="Reverse this receipt" action={undoReceiptAction.bind(null, id)} submit="Reverse" note="For a bounced cheque or a mistake. The posting is mirrored and the invoices it paid are outstanding again."><Inp name="date" label="Date" type="date" value={now} required /><Inp name="reason" label="Reason" required className="md:col-span-2" /></FormCard>}
    <RecordHistory ctx={ctx} entity="ar_receipt" id={id} />
  </>);
}
