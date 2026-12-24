import { notFound, redirect } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { arInvoices } from "@/db/schema";
import { getCtx } from "@/lib/session";
import { formLookups, today } from "@/lib/lookups";
import { getInvoice } from "@/domain/ar/invoices";
import { addDays } from "@/domain/core/lookup";
import { parties } from "@/db/schema";
import { PageHeader } from "@/components/ui";
import { InvoiceForm } from "../../new/form";

const LABEL = { invoice: "invoice", credit_note: "credit note", debit_note: "debit note" } as const;

export default async function EditInvoice({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  const ctx = await getCtx();
  const data = await getInvoice(ctx, id);
  if (!data) notFound();
  const { invoice: inv, lines } = data;
  if (inv.status !== "draft") redirect(`/ar/invoices/${id}`);
  const [lk, [cust], posted] = await Promise.all([
    formLookups(ctx),
    ctx.db.select().from(parties).where(eq(parties.id, inv.customerId)),
    ctx.db.select({ id: arInvoices.id, number: arInvoices.number, customerId: arInvoices.customerId }).from(arInvoices)
      .where(and(eq(arInvoices.companyId, ctx.companyId), eq(arInvoices.status, "posted"), eq(arInvoices.docType, "invoice"))),
  ]);
  return (
    <>
      <PageHeader title={`Edit ${LABEL[inv.docType]} ${inv.number}`} subtitle="Drafts can be changed freely. Once posted, correct with a credit or debit note." />
      <InvoiceForm lookups={lk} defaultDate={today()} docType={inv.docType} original={null} postedInvoices={posted} draft={{
        id: inv.id, number: inv.number, customerId: inv.customerId, originalInvoiceId: inv.originalInvoiceId, txnType: inv.txnType,
        invoiceDate: inv.invoiceDate, dueDate: inv.dueDate, dueDateIsDefault: inv.dueDate === addDays(inv.invoiceDate, cust.paymentTermsDays),
        placeOfSupply: inv.placeOfSupply === cust.province ? "" : inv.placeOfSupply, locationId: inv.locationId, projectId: inv.projectId, reference: inv.reference,
        goodsMoved: inv.goodsMoved, taxOverrides: inv.taxOverrides, taxOverrideReason: inv.taxOverrideReason,
        lines: lines.map(({ line }) => ({ itemId: line.itemId ? String(line.itemId) : "", description: line.description, kind: line.kind, quantity: String(Number(line.quantity)), unitPrice: String(Number(line.unitPrice)), accountId: "" })),
      }} />
    </>
  );
}
