import { AddMany } from "@/components/add-many";
import Link from "next/link";
import { getCtx } from "@/lib/session";
import { formLookups } from "@/lib/lookups";
import { can } from "@/domain/core/permissions";
import { listExpenseCategories } from "@/domain/expenses";
import { saveExpenseCategoryAction } from "@/app/enterprise-actions";
import { SubmitForm } from "@/components/client";
import { AccountField } from "@/components/fields";
import { Badge, Card, EmptyRow, Field, Money, PageHeader } from "@/components/ui";

export default async function Categories({ searchParams }: { searchParams: Promise<{ edit?: string }> }) {
  const ctx = await getCtx(), want = (await searchParams).edit, rows = await listExpenseCategories(ctx), lk = await formLookups(ctx), edit = can(ctx, "master.edit"), e = rows.find((r) => String(r.c.id) === want)?.c;
  return (<>
    <PageHeader title="Expense categories and limits" subtitle="The company's expense policy. Claims that break a limit cannot be saved." actions={<AddMany kind="expenseCategories" />} />
    <Card><table className="table"><thead><tr><th>Category</th><th>Posts to</th><th className="num">Most allowed per line</th><th className="num">Receipt needed from</th><th>Status</th><th /></tr></thead><tbody>{rows.length === 0 && <EmptyRow cols={6}>No categories yet. Add travel, meals, fuel and so on below.</EmptyRow>}
      {rows.map(({ c, account }) => <tr key={c.id}><td>{c.name}</td><td><span className="code text-muted">{account.code}</span> {account.name}</td><td className="num">{c.lineLimit ? <Money value={c.lineLimit} /> : "No limit"}</td><td className="num">{c.receiptAbove ? <Money value={c.receiptAbove} /> : "Not required"}</td><td><Badge tone={c.isActive ? "good" : "neutral"}>{c.isActive ? "active" : "inactive"}</Badge></td><td className="text-right">{edit && <Link className="link" href={`?edit=${c.id}`}>Edit</Link>}</td></tr>)}</tbody></table></Card>
    {edit && <Card className="mt-4" title={e ? `Edit ${e.name}` : "New category"}><SubmitForm key={e?.id ?? "new"} action={saveExpenseCategoryAction} submitLabel="Save category" className="p-4">{e && <input type="hidden" name="id" value={e.id} />}<div className="grid grid-cols-1 gap-3 md:grid-cols-3">
      <Field label="Name"><input name="name" required className="input" defaultValue={e?.name} /></Field><Field label="Expense account"><AccountField name="accountId" accounts={lk.accounts.filter((a) => ["operating_expense", "cost_of_sales"].includes(a.class) && !a.isControl)} defaultValue={e?.accountId} /></Field><Field label="Most allowed per line (Rs, blank for no limit)"><input name="lineLimit" inputMode="decimal" className="input num" defaultValue={e?.lineLimit ?? ""} /></Field>
      <Field label="Receipt needed from (Rs, blank if never)"><input name="receiptAbove" inputMode="decimal" className="input num" defaultValue={e?.receiptAbove ?? ""} /></Field><label className="flex items-center gap-2 pt-5 text-[13px]"><input type="checkbox" name="isActive" defaultChecked={e?.isActive ?? true} /> Active</label></div></SubmitForm></Card>}
  </>);
}
