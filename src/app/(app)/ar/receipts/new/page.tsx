import { AddMany } from "@/components/add-many";
import { and, eq, inArray } from "drizzle-orm";
import { arInvoices } from "@/db/schema";
import { getCtx } from "@/lib/session";
import { formLookups, today } from "@/lib/lookups";
import { PageHeader } from "@/components/ui";
import { D } from "@/domain/money";
import { ReceiptForm } from "./form";

export default async function NewReceipt() {
  const ctx = await getCtx();
  const lk = await formLookups(ctx);
  const open = (await ctx.db.select().from(arInvoices).where(and(eq(arInvoices.companyId, ctx.companyId), eq(arInvoices.status, "posted"), inArray(arInvoices.docType, ["invoice", "debit_note"]))))
    .map((i) => ({ id: i.id, number: i.number, customerId: i.customerId, date: i.invoiceDate, open: D(i.total).minus(i.amountPaid).toFixed(2) }))
    .filter((i) => D(i.open).gt(0));
  return (
    <>
      <PageHeader title="Record customer receipt" subtitle="Enter what reached the bank and what the customer withheld. Allocations settle the gross amount." actions={<AddMany kind="receipts" />} />
      <ReceiptForm lookups={lk} openInvoices={open} defaultDate={today()} />
    </>
  );
}
