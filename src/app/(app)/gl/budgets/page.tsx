import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { fiscalYears } from "@/db/schema";
import { getCtx } from "@/lib/session";
import { can } from "@/domain/core/permissions";
import { CONTROL_LABEL, SCENARIOS, listBudgets } from "@/domain/budgets";
import { createBudgetAction } from "@/app/enterprise-actions";
import { SubmitForm } from "@/components/client";
import { Badge, Card, EmptyRow, Field, Money, PageHeader, Status } from "@/components/ui";

export default async function Budgets() {
  const ctx = await getCtx(), rows = await listBudgets(ctx), fys = await ctx.db.select().from(fiscalYears).where(eq(fiscalYears.companyId, ctx.companyId)).orderBy(asc(fiscalYears.startDate));
  return (<>
    <PageHeader title="Budgets" subtitle="Yearly plans by account, department and month. The approved base budget is the one spending is checked against." />
    <Card><table className="table"><thead><tr><th>Budget</th><th>Year</th><th>Scenario</th><th>Version</th><th className="num">Revenue</th><th className="num">Costs</th><th>When spending passes it</th><th>Prepared by</th><th>Status</th></tr></thead>
      <tbody>{rows.length === 0 && <EmptyRow cols={9}>No budgets yet. Create the first one below.</EmptyRow>}
        {rows.map(({ b, fy, by, revenue, cost }) => <tr key={b.id}><td><Link className="link" href={`/gl/budgets/${b.id}`}>{b.name}</Link></td><td>{fy}</td><td>{SCENARIOS[b.scenario as keyof typeof SCENARIOS]}</td><td>{b.version}</td><td className="num"><Money value={revenue} /></td><td className="num"><Money value={cost} /></td><td>{CONTROL_LABEL[b.control]}</td><td>{by}</td><td><Status value={b.status} /> {b.isFrozen && <Badge>frozen</Badge>}</td></tr>)}</tbody></table></Card>
    {can(ctx, "budget.manage") && <Card className="mt-4" title="New budget or revision"><SubmitForm action={createBudgetAction} submitLabel="Create budget" redirectTo="/gl/budgets/{id}" className="p-4"><div className="grid grid-cols-1 gap-3 md:grid-cols-3">
      <Field label="Name"><input name="name" className="input" required placeholder="Annual budget" /></Field>
      <Field label="Fiscal year"><select name="fiscalYearId" className="select">{fys.map((f) => <option key={f.id} value={f.id}>{f.code}</option>)}</select></Field>
      <Field label="Scenario"><select name="scenario" className="select">{Object.entries(SCENARIOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
      <Field label="Start from"><select name="copyFrom" className="select"><option value="">An empty budget</option><option value="actuals">This year&apos;s average monthly actuals</option>{rows.map(({ b, fy }) => <option key={b.id} value={b.id}>{b.name}, {fy} version {b.version}</option>)}</select></Field>
      <Field label="Change the copied amounts by %"><input name="increasePct" inputMode="decimal" className="input num" defaultValue="0" /></Field>
      <Field label="When spending passes the budget"><select name="control" className="select" defaultValue="warn">{Object.entries(CONTROL_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field></div></SubmitForm></Card>}
  </>);
}
