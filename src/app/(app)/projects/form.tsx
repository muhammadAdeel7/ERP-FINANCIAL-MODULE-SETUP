import type { projects } from "@/db/schema";
import type { Lookups } from "@/lib/lookups";
import { saveProjectAction } from "@/app/module-actions";
import { FormCard, Inp, Sel, opts } from "@/components/kit";

export function ProjectForm({ lk, p, today }: { lk: Lookups; p?: typeof projects.$inferSelect; today: string }) {
  return <FormCard id={p ? `p${p.id}` : "new"} title={p ? "Project details" : "New project"} action={saveProjectAction.bind(null, p?.id ?? null)} redirectTo={p ? undefined : "/projects/{id}"} note="The expected total cost measures how complete the project is (cost so far ÷ expected cost). Leave it blank to use the budget.">
    <Inp name="code" label="Code" value={p?.code} required /><Inp name="name" label="Name" value={p?.name} required className="md:col-span-2" />
    <Sel name="customerId" label="Customer (blank for an internal project)" options={opts(lk.customers)} value={p?.customerId} />
    <Inp name="manager" label="Project manager" value={p?.manager} /><Sel name="departmentId" label="Department" options={opts(lk.departments)} value={p?.departmentId} />
    <Inp name="startDate" label="Start" type="date" value={p?.startDate ?? today} required /><Inp name="endDate" label="Planned end" type="date" value={p?.endDate} />
    <Inp name="contractValue" label="Contract value" type="amount" value={p ? Number(p.contractValue) || "" : ""} /><Inp name="forecastCost" label="Expected total cost" type="amount" value={p?.forecastCost ? Number(p.forecastCost) : ""} />
    {p && <Sel name="status" label="Status" options={[{ value: "active", label: "Active" }, { value: "on_hold", label: "On hold" }]} value={p.status} blank={null} />}
  </FormCard>;
}
