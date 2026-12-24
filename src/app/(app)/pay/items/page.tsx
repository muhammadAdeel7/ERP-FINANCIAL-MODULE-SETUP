import { getCtx } from "@/lib/session";
import { formLookups } from "@/lib/lookups";
import { can } from "@/domain/core/permissions";
import { listComponents } from "@/domain/pay/people";
import { savePayItemAction } from "@/app/payroll-actions";
import { SubmitForm } from "@/components/client";
import { AccountField } from "@/components/fields";
import { Card, Field, PageHeader } from "@/components/ui";

const TAX: Record<string, string> = { taxable: "Taxed", exempt: "Tax free", medical: "Tax free up to 10% of basic" };
export default async function PayItems() {
  const ctx = await getCtx(), rows = await listComponents(ctx), edit = can(ctx, "payroll.manage"), accounts = edit ? (await formLookups(ctx)).accounts.filter((a) => !a.isControl && ["asset", "liability", "operating_expense", "cost_of_sales", "other", "revenue"].includes(a.class)) : [];
  const Form = ({ r }: { r?: (typeof rows)[number] }) => <SubmitForm action={savePayItemAction} submitLabel="Save pay item" resetOnSuccess={!r} className="p-4">{r && <><input type="hidden" name="id" value={r.c.id} /><input type="hidden" name="kind" value={r.c.kind} /></>}<div className="grid grid-cols-1 gap-3 md:grid-cols-3">
    <Field label="Name"><input name="name" required className="input" defaultValue={r?.c.name} /></Field>{!r && <Field label="Type"><select name="kind" className="select"><option value="earning">Paid to the employee</option><option value="deduction">Deducted from pay</option></select></Field>}
    {r?.c.kind !== "deduction" && <Field label={r ? "Income tax" : "Income tax (paid items only)"}><select name="tax" className="select" defaultValue={r?.c.tax ?? "taxable"}>{Object.entries(TAX).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>}
    <Field label="Account"><AccountField name="accountId" accounts={accounts} defaultValue={r?.c.accountId ?? ""} /></Field><Field label="Status"><select name="active" className="select" defaultValue={r && !r.c.isActive ? "no" : "yes"}><option value="yes">In use</option><option value="no">Not in use</option></select></Field></div></SubmitForm>;
  return (<>
    <PageHeader title="Pay items" subtitle="Allowances, overtime, bonuses and deductions. Basic pay, income tax, EOBI, SESSI, provident fund and gratuity are built in." />
    <Card className="mb-4"><table className="table"><thead><tr><th>Name</th><th>Type</th><th>Income tax</th><th>Account</th><th>Status</th></tr></thead><tbody>{rows.map((r) => <tr key={r.c.id}><td>{r.c.name}</td><td>{r.c.kind === "earning" ? "Paid" : "Deducted"}</td><td>{r.c.kind === "earning" ? TAX[r.c.tax] : "—"}</td><td><span className="code">{r.account.code}</span> {r.account.name}</td><td>{r.c.isActive ? "In use" : "Not in use"}</td></tr>)}</tbody></table></Card>
    {edit && <><Card title="Add a pay item" className="mb-4"><Form /></Card><Card title="Change a pay item">{rows.map((r) => <details key={r.c.id} className="border-b border-line last:border-0"><summary className="link cursor-pointer px-4 py-2.5 text-[13px]">{r.c.name}</summary><Form r={r} /></details>)}</Card></>}
  </>);
}
