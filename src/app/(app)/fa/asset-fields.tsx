import type { Lookups } from "@/lib/lookups";
import type { assetCategories } from "@/db/schema";
import { Field } from "@/components/ui";

type Cat = typeof assetCategories.$inferSelect;
const METHOD: Record<string, string> = { straight_line: "straight line", reducing_balance: "reducing balance", double_declining: "double declining", sum_of_years: "sum of the years' digits", units: "units of output", none: "not depreciated" };

/** Shared asset fields for manual additions and additions from Payables. */
export function AssetFields({ cats, lk, defaults = {}, only }: { cats: Cat[]; lk: Lookups; defaults?: Record<string, string | number | null | undefined>; only?: number[] }) {
  const list = cats.filter((c) => c.isActive && (!only || only.includes(c.id)));
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
      <Field label="Description" className="md:col-span-2"><input name="description" required defaultValue={defaults.description ?? ""} className="input" /></Field>
      <Field label="Category"><select name="categoryId" required defaultValue={defaults.categoryId ?? list[0]?.id} className="select">
        {list.map((c) => <option key={c.id} value={c.id}>{c.code} · {c.name} ({METHOD[c.method]}{c.lifeMonths ? `, ${c.lifeMonths} months` : c.rbRate ? `, ${Number(c.rbRate)}% a year` : ""})</option>)}</select></Field>
      <Field label="Date placed in service"><input name="inServiceDate" type="date" required defaultValue={defaults.inServiceDate ?? ""} className="input" /></Field>
      <Field label="Residual value"><input name="residualValue" inputMode="decimal" defaultValue="0" className="input num" /></Field>
      <Field label="Life in months (blank = category default)"><input name="lifeMonths" inputMode="numeric" className="input num" /></Field>
      <Field label="Department"><select name="departmentId" defaultValue={defaults.departmentId ?? ""} className="select"><option value="">—</option>{lk.departments.map((d) => <option key={d.id} value={d.id}>{d.code} · {d.name}</option>)}</select></Field>
      <Field label="Location"><select name="locationId" defaultValue={defaults.locationId ?? lk.locations[0]?.id} className="select"><option value="">—</option>{lk.locations.map((l) => <option key={l.id} value={l.id}>{l.code} · {l.name}</option>)}</select></Field>
      <Field label="Custodian"><input name="custodian" className="input" /></Field>
      <Field label="Tag number"><input name="tagNo" className="input" /></Field>
      <Field label="Serial number"><input name="serialNo" className="input" /></Field>
      <Field label="Reducing-balance rate % (blank = category default)"><input name="rbRate" inputMode="decimal" className="input num" /></Field>
      <Field label="Output expected in its life (units method only)"><input name="unitsTotal" inputMode="decimal" className="input num" /></Field>
    </div>
  );
}
