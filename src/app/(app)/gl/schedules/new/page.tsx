import { getCtx } from "@/lib/session";
import { formLookups, today } from "@/lib/lookups";
import { KIND_LABEL, type ScheduleKind } from "@/domain/schedules";
import { createScheduleAction, previewScheduleAction } from "@/app/enterprise-actions";
import { AccountField, ScheduleForm } from "@/components/fields";
import { Card, Field, PageHeader } from "@/components/ui";

const HELP: Record<ScheduleKind, string> = {
  prepaid: "For insurance, rent or subscriptions paid ahead. The cost moves to expense in equal monthly parts.", deferred_revenue: "For sales billed ahead of the service. Revenue is recognised in equal monthly parts.",
  lease: "The liability is the present value of the payments at your borrowing rate. Leave out rents for 12 months or less and low-value items; enter those as ordinary bills.",
  loan: "Instalments and mark-up are worked out for the whole term.", deposit: "Profit is accrued monthly and received with the deposit at maturity.",
};

export default async function NewSchedule({ searchParams }: { searchParams: Promise<{ kind?: string }> }) {
  const ctx = await getCtx(), k = (await searchParams).kind, kind = (k && k in KIND_LABEL ? k : "prepaid") as ScheduleKind, lk = await formLookups(ctx);
  const spread = kind === "prepaid" || kind === "deferred_revenue", pl = lk.accounts.filter((a) => !a.isControl && (kind === "prepaid" ? ["operating_expense", "cost_of_sales", "other"] : ["revenue"]).includes(a.class));
  const parties = kind === "deferred_revenue" ? lk.customers : lk.vendors, amount = (name: string, label: string, req = false, dflt = "") => <Field label={label}><input name={name} inputMode="decimal" className="input num" required={req} defaultValue={dflt} /></Field>;
  return (<>
    <PageHeader title={`New ${KIND_LABEL[kind].toLowerCase()}`} subtitle={HELP[kind]} />
    <Card><ScheduleForm key={kind} action={createScheduleAction} preview={previewScheduleAction} amountLabel={kind === "lease" ? "Lease liability at present value:" : "Amount:"}>
      <input type="hidden" name="kind" value={kind} />
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <Field label="Name"><input name="name" className="input" required placeholder={kind === "lease" ? "Head office, 3rd floor" : kind === "loan" ? "Term finance, HBL" : kind === "deposit" ? "6-month term deposit" : "Vehicle insurance 2026-27"} /></Field>
        {kind !== "deposit" && kind !== "loan" && <Field label={kind === "deferred_revenue" ? "Customer (optional)" : "Supplier (optional)"}><select name="partyId" className="select"><option value="">None</option>{parties.map((p) => <option key={p.id} value={p.id}>{p.code} · {p.name}</option>)}</select></Field>}
        <Field label="Agreement or policy number (optional)"><input name="reference" className="input" /></Field>
        <Field label={kind === "loan" ? "Date received" : kind === "deposit" ? "Date placed" : "Start date"}><input type="date" name="startDate" className="input" required defaultValue={today()} /></Field>
        <Field label="Number of months"><input name="months" type="number" min={1} max={600} className="input" required defaultValue={12} /></Field>
        {amount("amount", kind === "lease" ? "Monthly rent (Rs)" : "Amount (Rs)", true)}
        {!spread && amount("annualRate", kind === "lease" ? "Borrowing rate, % a year" : "Rate, % a year", true)}
        {kind === "lease" && <><Field label="Rent is paid"><select name="timing" className="select"><option value="advance">At the start of each month</option><option value="arrears">At the end of each month</option></select></Field>
          {amount("escalation", "Yearly rent increase, %", false, "0")}{amount("directCosts", "Setup costs paid, such as legal fees (Rs)", false, "0")}</>}
        {kind === "loan" && <Field label="Repayment"><select name="method" className="select"><option value="emi">Equal instalments</option><option value="equal_principal">Equal principal, falling mark-up</option><option value="bullet">Mark-up monthly, principal at the end</option></select></Field>}
        {kind === "deposit" && amount("whtRate", "Tax the bank withholds on profit, %", true, "0")}
        {spread && <><Field label={kind === "prepaid" ? "Expense account" : "Revenue account"}><AccountField name="targetAccountId" accounts={pl} /></Field>
          <Field label="Account it was posted to (blank if already in the right one)"><AccountField name="sourceAccountId" accounts={lk.accounts.filter((a) => !a.isControl)} /></Field></>}
        {!spread && <Field label="Bank account"><select name="bankAccountId" className="select" required>{lk.banks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field>}
        <Field label="Department (optional)"><select name="departmentId" className="select"><option value="">None</option>{lk.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>
        <Field label="Location (optional)"><select name="locationId" className="select"><option value="">None</option>{lk.locations.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>
      </div>
      <div className="mt-3 space-y-2 text-[13px]">
        {kind === "loan" && <label className="flex items-center gap-2"><input type="checkbox" name="shortTerm" /> Short-term borrowing (repaid within a year)</label>}
        {!spread && <label className="flex items-center gap-2"><input type="checkbox" name="skipOpening" /> The opening entry is already in the ledger: keep the schedule but do not post it again</label>}
      </div>
    </ScheduleForm></Card>
    {spread && <p className="mt-3 text-[12.5px] text-muted">{kind === "prepaid" ? "Example: an insurance bill was posted to Insurance expense. Enter Insurance as both accounts: the full amount moves to Prepaid expenses today and comes back month by month." : "Example: a yearly support contract was invoiced to Sales, services. Enter that account as both: the full amount moves to Advances from customers today and is recognised month by month."}</p>}
  </>);
}
