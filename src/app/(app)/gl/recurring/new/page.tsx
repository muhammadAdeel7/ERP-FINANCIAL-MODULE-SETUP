import { getCtx } from "@/lib/session";
import { formLookups, today } from "@/lib/lookups";
import { PageHeader } from "@/components/ui";
import { JournalForm } from "../../journals/new/form";

export default async function NewRecurring() {
  const ctx = await getCtx();
  const lk = await formLookups(ctx);
  return (<>
    <PageHeader title="New recurring journal" subtitle="Enter the journal once. On each due date it is created again and sent for approval, like any manual journal." />
    <JournalForm lookups={lk} defaultDate={today()} recurring />
  </>);
}
