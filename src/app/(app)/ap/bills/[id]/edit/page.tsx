import { notFound, redirect } from "next/navigation";
import { getCtx } from "@/lib/session";
import { formLookups, today } from "@/lib/lookups";
import { getBill } from "@/domain/ap/bills";
import { PageHeader } from "@/components/ui";
import { BillForm } from "../../new/form";

export default async function EditBill({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  const ctx = await getCtx();
  const data = await getBill(ctx, id);
  if (!data) notFound();
  const { bill: b, lines } = data;
  if (b.status !== "draft") redirect(`/ap/bills/${id}`);
  const lk = await formLookups(ctx);
  return (
    <>
      <PageHeader title={`Edit bill ${b.number}`} subtitle="Drafts can be changed freely. Once posted, correct with a debit note." />
      <BillForm lookups={lk} defaultDate={today()} draft={{
        id: b.id, vendorId: b.vendorId, billDate: b.billDate, dueDate: b.dueDate, supplierInvoiceNo: b.supplierInvoiceNo, supplierFbrInvoiceNo: b.supplierFbrInvoiceNo,
        whtCategoryId: b.whtCategoryId, locationId: b.locationId, departmentId: b.departmentId, projectId: b.projectId, taxOverrides: b.taxOverrides, taxOverrideReason: b.taxOverrideReason,
        lines: lines.map(({ line }) => ({ itemId: line.itemId ? String(line.itemId) : "", description: line.description, kind: line.kind, quantity: String(Number(line.quantity)), unitPrice: String(Number(line.unitPrice)), accountId: String(line.accountId) })),
      }} />
    </>
  );
}
