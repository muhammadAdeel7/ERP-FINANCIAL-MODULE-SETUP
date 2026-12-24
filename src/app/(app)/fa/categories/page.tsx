import { AddMany } from "@/components/add-many";
import Link from "next/link";
import { getCtx } from "@/lib/session";
import { formLookups } from "@/lib/lookups";
import { listCategories } from "@/domain/fa/assets";
import { saveCategoryAction } from "@/app/actions";
import { SubmitForm } from "@/components/client";
import { Badge, Card, Field, PageHeader } from "@/components/ui";

export default async function Categories({ searchParams }: { searchParams: Promise<{ edit?: string }> }) {
  const ctx = await getCtx();
  const { edit } = await searchParams;
  const [cats, lk] = await Promise.all([listCategories(ctx), formLookups(ctx)]);
  const acc = new Map(lk.accounts.map((a) => [a.id, a]));
  const e = cats.find((c) => String(c.id) === edit);
  const assets = lk.accounts.filter((a) => /^1[5-7]/.test(a.code));
  const expense = lk.accounts.filter((a) => a.class === "operating_expense");
  const code = (id: number | null) => (id ? acc.get(id)?.code : "—");
  return (
    <>
      <PageHeader title="Asset categories" subtitle="Accounts and default depreciation rules for each kind of asset." actions={<AddMany kind="assetCategories" />} />
      <Card>
        <table className="table">
          <thead><tr><th>Code</th><th>Name</th><th>Cost account</th><th>Accum. depr.</th><th>Expense</th><th>Method</th><th className="num">Life (months)</th><th className="num">RB rate</th><th className="num">Tax rate</th><th></th></tr></thead>
          <tbody>{cats.map((c) => <tr key={c.id}><td className="code">{c.code}</td><td>{c.name} {!c.isActive && <Badge tone="bad">inactive</Badge>}</td><td className="code">{code(c.assetAccountId)}</td><td className="code">{code(c.accumAccountId)}</td>
            <td className="code">{code(c.expenseAccountId)}</td><td>{c.method.replace(/_/g, " ")}</td><td className="num">{c.lifeMonths ?? ""}</td><td className="num">{c.rbRate ? `${Number(c.rbRate)}%` : ""}</td><td className="num">{c.taxRate ? `${Number(c.taxRate)}%` : ""}</td>
            <td><Link className="link" href={`?edit=${c.id}`}>Edit</Link></td></tr>)}</tbody>
        </table>
      </Card>
      <Card className="mt-4" title={e ? `Edit ${e.code}` : "New category"} actions={e && <Link className="link text-[13px]" href="/fa/categories">New instead</Link>}>
        <SubmitForm key={e?.id ?? "new"} action={saveCategoryAction} className="p-4">
          {e && <input type="hidden" name="id" value={e.id} />}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
            <Field label="Code"><input name="code" required defaultValue={e?.code} className="input" /></Field>
            <Field label="Name" className="md:col-span-2"><input name="name" required defaultValue={e?.name} className="input" /></Field>
            <Field label="Method"><select name="method" defaultValue={e?.method ?? "straight_line"} className="select"><option value="straight_line">Straight line</option><option value="reducing_balance">Reducing balance</option><option value="double_declining">Double declining balance</option><option value="sum_of_years">Sum of the years&apos; digits</option><option value="units">Units of output</option><option value="none">Not depreciated</option></select></Field>
            <Field label="Cost account"><select name="assetAccountId" defaultValue={e?.assetAccountId} className="select">{assets.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}</select></Field>
            <Field label="Accumulated depreciation"><select name="accumAccountId" defaultValue={e?.accumAccountId ?? ""} className="select"><option value="">—</option>{assets.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}</select></Field>
            <Field label="Depreciation expense"><select name="expenseAccountId" defaultValue={e?.expenseAccountId ?? ""} className="select"><option value="">—</option>{expense.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}</select></Field>
            <Field label="Life in months"><input name="lifeMonths" defaultValue={e?.lifeMonths ?? ""} className="input num" /></Field>
            <Field label="Reducing-balance rate %"><input name="rbRate" defaultValue={e?.rbRate ? Number(e.rbRate) : ""} className="input num" /></Field>
            <Field label="Tax depreciation rate % (Third Schedule)"><input name="taxRate" defaultValue={e?.taxRate ? Number(e.taxRate) : ""} className="input num" /></Field>
            <label className="flex items-center gap-2 pt-5 text-[13px]"><input type="checkbox" name="isActive" defaultChecked={e?.isActive ?? true} /> Active</label>
          </div>
        </SubmitForm>
      </Card>
    </>
  );
}
