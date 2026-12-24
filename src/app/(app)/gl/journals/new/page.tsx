import { AddMany } from "@/components/add-many";
import { getCtx } from "@/lib/session";
import { formLookups, today } from "@/lib/lookups";
import { PageHeader } from "@/components/ui";
import { JournalForm } from "./form";

export default async function NewJournal() {
  const ctx = await getCtx();
  const lk = await formLookups(ctx);
  return (
    <>
      <PageHeader title="New manual journal" subtitle="Saved as a draft. It must be approved by someone other than the preparer before it can be posted." actions={<AddMany kind="journals" />} />
      <JournalForm lookups={lk} defaultDate={today()} />
    </>
  );
}
