import type { employees } from "@/db/schema";
import type { Lookups } from "@/lib/lookups";
import type { listComponents } from "@/domain/pay/people";
import { D } from "@/domain/money";
import { saveEmployeeAction } from "@/app/payroll-actions";
import { SubmitForm } from "./client";
import { Card, Field } from "./ui";

type Items = Awaited<ReturnType<typeof listComponents>>;
const plain = (v?: string | null) => (v && !D(v).isZero() ? D(v).toString() : "");
const TAX: Record<string, string> = { taxable: "", exempt: ", tax free", medical: ", tax free up to 10% of basic" };

/** Basic pay and each regular pay item. */
export function SalaryFields({ items, month, basic, amounts = [] }: { items: Items; month: string; basic?: string; amounts?: { componentId: number; amount: string }[] }) {
  const of = (id: number) => amounts.find((a) => a.componentId === id)?.amount;
  return <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
    <Field label="From the start of"><input type="month" name="salaryFrom" required className="input" defaultValue={month} /></Field>
    <Field label="Basic pay a month"><input name="basic" required inputMode="decimal" className="input num" defaultValue={plain(basic)} /></Field>
    {items.filter((i) => (i.c.isActive && i.account.code !== "2370") || of(i.c.id)).map(({ c }) => <Field key={c.id} label={`${c.name}${c.kind === "deduction" ? " (deducted)" : TAX[c.tax]}`}><input name={`i_${c.id}`} inputMode="decimal" className="input num" defaultValue={plain(of(c.id))} /></Field>)}
  </div>;
}

export function EmployeeForm({ lk, e, items, month }: { lk: Lookups; e?: typeof employees.$inferSelect; items: Items; month: string }) {
  const H = ({ children }: { children: string }) => <h3 className="mb-2 mt-5 text-[14px] font-semibold">{children}</h3>;
  return <Card title={e ? "Details" : undefined}><SubmitForm action={saveEmployeeAction.bind(null, e?.id ?? null)} submitLabel="Save employee" redirectTo={e ? undefined : "/pay/employees/{id}"} className="p-4">
    <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
      <Field label="Employee number"><input name="code" required maxLength={20} className="input" defaultValue={e?.code} /></Field>
      <Field label="Name"><input name="name" required className="input" defaultValue={e?.name} /></Field>
      <Field label="Job title"><input name="designation" className="input" defaultValue={e?.designation ?? ""} /></Field>
      <Field label="CNIC"><input name="cnic" className="input" placeholder="42201-1234567-1" defaultValue={e?.cnic ?? ""} /></Field>
      <Field label="Department"><select name="departmentId" className="select" defaultValue={e?.departmentId ?? ""}><option value="">None</option>{lk.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>
      <Field label="Location"><select name="locationId" className="select" defaultValue={e?.locationId ?? ""}><option value="">None</option>{lk.locations.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>
      <Field label="Joined"><input type="date" name="joinDate" required className="input" defaultValue={e?.joinDate} /></Field>
      <Field label="Last working day (blank while employed)"><input type="date" name="leaveDate" className="input" defaultValue={e?.leaveDate ?? ""} /></Field>
    </div>
    <H>Bank account</H>
    <div className="grid grid-cols-1 gap-3 md:grid-cols-3"><Field label="Bank"><input name="bankName" className="input" defaultValue={e?.bankName ?? ""} /></Field><Field label="IBAN" className="md:col-span-2"><input name="iban" className="input" placeholder="PK…" defaultValue={e?.iban ?? ""} /></Field></div>
    {!e && <><H>Salary</H><SalaryFields items={items} month={month} /></>}
    <H>Contributions</H>
    <div className="mb-3 flex flex-wrap gap-5 text-[13px]">{([["eobi", "Covered by EOBI", e?.eobi], ["sessi", "Covered by SESSI", e?.sessi], ["gratuity", "Set aside gratuity (one month's basic a year)", e?.gratuity]] as const).map(([n, l, v]) => <label key={n} className="flex items-center gap-2"><input type="checkbox" name={n} defaultChecked={v} />{l}</label>)}</div>
    <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
      <Field label="EOBI number"><input name="eobiNo" className="input" defaultValue={e?.eobiNo ?? ""} /></Field>
      <Field label="Provident fund from employee, % of basic"><input name="pfEmployee" inputMode="decimal" className="input num" defaultValue={plain(e?.pfEmployee)} /></Field>
      <Field label="Provident fund from company, % of basic"><input name="pfEmployer" inputMode="decimal" className="input num" defaultValue={plain(e?.pfEmployer)} /></Field>
    </div>
    <H>Before this system</H>
    <p className="mb-2 text-[12.5px] text-muted">Pay and tax already recorded elsewhere this tax year, from salary slips or a previous employer. Without it, the yearly tax will be too low.</p>
    <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
      <Field label="Tax year"><input name="openingYear" inputMode="numeric" className="input num" placeholder="2027" defaultValue={e?.openingYear ?? ""} /></Field>
      <Field label="Taxable pay so far"><input name="openingTaxable" inputMode="decimal" className="input num" defaultValue={plain(e?.openingTaxable)} /></Field>
      <Field label="Tax taken so far"><input name="openingTax" inputMode="decimal" className="input num" defaultValue={plain(e?.openingTax)} /></Field>
      <Field label="Gratuity already set aside"><input name="openingGratuity" inputMode="decimal" className="input num" defaultValue={plain(e?.openingGratuity)} /></Field>
    </div>
  </SubmitForm></Card>;
}
