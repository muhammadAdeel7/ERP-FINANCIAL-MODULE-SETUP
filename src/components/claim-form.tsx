import Link from "next/link";
import type { Ctx } from "@/domain/core/context";
import { formLookups, today } from "@/lib/lookups";
import { listAdvances, listExpenseCategories, type getClaim } from "@/domain/expenses";
import { D, formatMoney } from "@/domain/money";
import { saveClaimAction } from "@/app/enterprise-actions";
import { LinesForm } from "./fields";
import { Card, Field, Notice } from "./ui";

export async function ClaimForm({ ctx, claim }: { ctx: Ctx; claim?: NonNullable<Awaited<ReturnType<typeof getClaim>>> }) {
  const lk = await formLookups(ctx), cats = (await listExpenseCategories(ctx)).filter((c) => c.c.isActive), adv = (await listAdvances(ctx)).filter((a) => D(a.amount).gt(a.settled)), c = claim?.c;
  if (!cats.length) return <Notice tone="info">Add at least one expense category first, in <Link className="link" href="/ap/expenses/categories">Categories and limits</Link>.</Notice>;
  return <Card><LinesForm action={saveClaimAction.bind(null, c?.id ?? null)} redirectTo="/ap/expenses/{id}" submitLabel="Save claim" blank={{ expenseDate: "", categoryId: "", description: "", receiptNo: "", amount: "" }}
    initial={claim?.lines.map(({ l }) => ({ expenseDate: l.expenseDate, categoryId: String(l.categoryId), description: l.description, receiptNo: l.receiptNo ?? "", amount: l.amount }))}
    columns={[{ key: "expenseDate", label: "Date spent", type: "date", width: "130px" }, { key: "categoryId", label: "Category", type: "select", width: "150px", options: cats.map(({ c: x }) => ({ value: String(x.id), label: x.name })) }, { key: "description", label: "Description", width: "200px" }, { key: "receiptNo", label: "Receipt number", width: "120px" }, { key: "amount", label: "Amount (Rs)", type: "amount", width: "120px" }]}>
    <div className="grid grid-cols-1 gap-3 p-4 md:grid-cols-3">
      <Field label="Employee"><input name="employee" required className="input" defaultValue={c?.employee} /></Field><Field label="Purpose"><input name="purpose" required className="input" defaultValue={c?.purpose} placeholder="Client visit, Lahore" /></Field><Field label="Claim date"><input type="date" name="claimDate" required className="input" defaultValue={c?.claimDate ?? today()} /></Field>
      <Field label="Department"><select name="departmentId" className="select" defaultValue={c?.departmentId ?? ""}><option value="">None</option>{lk.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>
      <Field label="Project"><select name="projectId" className="select" defaultValue={c?.projectId ?? ""}><option value="">None</option>{lk.projects.map((d) => <option key={d.id} value={d.id}>{d.code} · {d.name}</option>)}</select></Field>
      <Field label="Use an advance"><select name="advanceId" className="select" defaultValue={c?.advanceId ?? ""}><option value="">No advance</option>{adv.map((a) => <option key={a.id} value={a.id}>{a.number}, {a.employee}, Rs {formatMoney(D(a.amount).minus(a.settled))} left</option>)}</select></Field>
    </div></LinesForm></Card>;
}
