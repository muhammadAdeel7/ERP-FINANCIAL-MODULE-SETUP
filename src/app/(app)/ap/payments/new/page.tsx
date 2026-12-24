import { AddMany } from "@/components/add-many";
import { and, eq } from "drizzle-orm";
import { apBills } from "@/db/schema";
import { getCtx } from "@/lib/session";
import { formLookups, today } from "@/lib/lookups";
import { PageHeader } from "@/components/ui";
import { D } from "@/domain/money";
import { PaymentForm } from "./form";

export default async function NewPayment({ searchParams }: { searchParams: Promise<{ vendor?: string }> }) {
  const sp = await searchParams;
  const ctx = await getCtx();
  const lk = await formLookups(ctx);
  const open = (await ctx.db.select().from(apBills).where(and(eq(apBills.companyId, ctx.companyId), eq(apBills.status, "posted"), eq(apBills.docType, "bill"))))
    .map((b) => ({ id: b.id, number: b.number, vendorId: b.vendorId, date: b.billDate, due: b.dueDate, supplierInvoiceNo: b.supplierInvoiceNo, open: D(b.total).minus(b.amountPaid).toFixed(2) }))
    .filter((b) => D(b.open).gt(0));
  return (
    <>
      <PageHeader title="Pay vendors" subtitle="Withholding is worked out from each bill's category and the vendor's ATL status on the payment date." actions={<AddMany kind="payments" />} />
      <PaymentForm lookups={lk} openBills={open} defaultDate={today()} defaultVendor={sp.vendor ?? ""} />
    </>
  );
}
