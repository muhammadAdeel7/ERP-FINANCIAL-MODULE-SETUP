import { AddMany } from "@/components/add-many";
import { and, eq } from "drizzle-orm";
import { arInvoiceLines, arInvoices } from "@/db/schema";
import { getCtx } from "@/lib/session";
import { formLookups, today } from "@/lib/lookups";
import { PageHeader } from "@/components/ui";
import { InvoiceForm } from "./form";

export default async function NewInvoice({ searchParams }: { searchParams: Promise<{ type?: string; original?: string }> }) {
  const sp = await searchParams;
  const ctx = await getCtx();
  const lk = await formLookups(ctx);
  const docType = (sp.type === "credit_note" || sp.type === "debit_note" ? sp.type : "invoice") as "invoice" | "credit_note" | "debit_note";
  let original = null;
  if (sp.original) {
    const [o] = await ctx.db.select().from(arInvoices).where(and(eq(arInvoices.id, Number(sp.original)), eq(arInvoices.companyId, ctx.companyId)));
    if (o) original = { ...o, lines: await ctx.db.select().from(arInvoiceLines).where(eq(arInvoiceLines.invoiceId, o.id)) };
  }
  const posted = await ctx.db.select({ id: arInvoices.id, number: arInvoices.number, customerId: arInvoices.customerId }).from(arInvoices)
    .where(and(eq(arInvoices.companyId, ctx.companyId), eq(arInvoices.status, "posted"), eq(arInvoices.docType, "invoice")));
  const title = docType === "invoice" ? "New sales invoice" : docType === "credit_note" ? "New credit note" : "New debit note";
  return (
    <>
      <PageHeader title={title} subtitle="Tax is calculated by the tax engine from the item, the customer's registration and the place of supply. Saved as a draft until posted." actions={<AddMany kind="invoices" />} />
      <InvoiceForm lookups={lk} defaultDate={today()} docType={docType} original={original ? {
        id: original.id, number: original.number, customerId: original.customerId, txnType: original.txnType,
        lines: original.lines.map((l) => ({ itemId: l.itemId ? String(l.itemId) : "", description: l.description, kind: l.kind, quantity: String(Number(l.quantity)), unitPrice: String(Number(l.unitPrice)), accountId: "" })),
      } : null} postedInvoices={posted} />
    </>
  );
}
