import { getCtx } from "@/lib/session";
import { formLookups, today } from "@/lib/lookups";
import { PageHeader } from "@/components/ui";
import { StatementForm } from "./form";

export default async function NewStatement() {
  const ctx = await getCtx();
  const lk = await formLookups(ctx);
  return (
    <>
      <PageHeader title="Enter or import bank statement" subtitle="Type the lines, or paste the CSV your bank's internet banking exports. Opening plus lines must equal closing." />
      <StatementForm banks={lk.banks} today={today()} />
    </>
  );
}
