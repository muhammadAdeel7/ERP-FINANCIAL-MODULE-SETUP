import type { planScenarios } from "@/db/schema";
import { saveScenarioAction } from "@/app/module-actions";
import { FormCard, Inp, Sel, words } from "@/components/kit";

export function ScenarioForm({ s, start }: { s?: typeof planScenarios.$inferSelect; start: string }) {
  const d = s?.drivers;
  return <FormCard id={s ? `s${s.id}` : "new"} title={s ? "Change the assumptions" : "New scenario"} action={saveScenarioAction.bind(null, s?.id ?? null)} redirectTo={s ? undefined : "/plan/{id}"} note="Starts from the average of your last twelve full months. Leave an assumption blank to keep it as it is now.">
    <Inp name="name" label="Name" value={s?.name} required /><Sel name="kind" label="Case" blank={null} value={s?.kind ?? "expected"} options={words(["best", "expected", "worst", "other"])} /><Inp name="startDate" label="First month" type="date" value={s?.startDate ?? start} required /><Inp name="months" label="Months" type="amount" value={s?.months ?? 12} required />
    <Inp name="revenueGrowth" label="Sales growth, % a year" type="amount" value={d?.revenueGrowth} /><Inp name="costOfSales" label="Cost of sales, % of sales" type="amount" value={d?.costOfSales} /><Inp name="costGrowth" label="Expense growth, % a year" type="amount" value={d?.costGrowth} /><Inp name="oneOff" label="One-off cost in the first month" type="amount" value={d?.oneOff} />
    <Inp name="collectionDays" label="Days customers take to pay" type="amount" value={d?.collectionDays} /><Inp name="paymentDays" label="Days we take to pay" type="amount" value={d?.paymentDays} /><Inp name="capex" label="Spending on assets, in total" type="amount" value={d?.capex} /><Inp name="note" label="Note" value={s?.note} />
  </FormCard>;
}
