import { AddMany } from "@/components/add-many";
import { getCtx } from "@/lib/session";
import { formLookups } from "@/lib/lookups";
import { PageHeader } from "@/components/ui";
import { ItemForm } from "@/components/item-form";

export default async function NewItem() {
  return <><PageHeader title="New item" subtitle="Goods kept in stock are counted and valued. Everything else is charged to its purchase account when bought." actions={<AddMany kind="items" />} /><ItemForm lk={await formLookups(await getCtx())} /></>;
}
