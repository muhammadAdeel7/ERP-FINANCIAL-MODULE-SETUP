import { AddMany } from "@/components/add-many";
import { getCtx } from "@/lib/session";
import { formLookups, today } from "@/lib/lookups";
import { PageHeader } from "@/components/ui";
import { BillForm } from "./form";

export default async function NewBill() {
  const ctx = await getCtx();
  const lk = await formLookups(ctx);
  return (
    <>
      <PageHeader title="Enter vendor bill" subtitle="The tax engine checks the supplier's registration and ATL status before allowing input tax." actions={<AddMany kind="bills" />} />
      <BillForm lookups={lk} defaultDate={today()} />
    </>
  );
}
