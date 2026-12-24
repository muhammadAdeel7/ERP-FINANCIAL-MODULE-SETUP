import { AddMany } from "@/components/add-many";
import { getCtx } from "@/lib/session";
import { formLookups, today } from "@/lib/lookups";
import { listComponents } from "@/domain/pay/people";
import { EmployeeForm } from "@/components/pay-form";
import { PageHeader } from "@/components/ui";

export default async function NewEmployee() {
  const ctx = await getCtx();
  return <><PageHeader title="New employee" subtitle="Their details, bank account and starting salary." actions={<AddMany kind="employees" />} /><EmployeeForm lk={await formLookups(ctx)} items={await listComponents(ctx)} month={today().slice(0, 7)} /></>;
}
