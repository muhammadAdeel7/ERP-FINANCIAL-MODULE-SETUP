import { AddMany } from "@/components/add-many";
import { getCtx } from "@/lib/session";
import { formLookups } from "@/lib/lookups";
import { OrderForm } from "@/components/order-form";
import { PageHeader } from "@/components/ui";

export default async function NewOrder() {
  return (<><PageHeader title="New purchase order" subtitle="Saved as a draft. Nothing is posted until goods are received." actions={<AddMany kind="orders" />} /><OrderForm lk={await formLookups(await getCtx())} /></>);
}
