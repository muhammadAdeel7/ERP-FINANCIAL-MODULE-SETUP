import { notFound } from "next/navigation";
import { getCtx } from "@/lib/session";
import { formLookups, today } from "@/lib/lookups";
import { can } from "@/domain/core/permissions";
import { getEmployee, listComponents } from "@/domain/pay/people";
import { nextMonth, salaryIn } from "@/domain/pay/calc";
import { gratuityHeld } from "@/domain/pay/runs";
import { changeSalaryAction } from "@/app/payroll-actions";
import { SubmitForm } from "@/components/client";
import { Files } from "@/components/files";
import { RecordHistory } from "@/components/history";
import { EmployeeForm, SalaryFields } from "@/components/pay-form";
import { Card, Field, Money, PageHeader, fmtDate } from "@/components/ui";

export default async function EmployeePage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id) || 0, ctx = await getCtx(), g = await getEmployee(ctx, id); if (!g) notFound();
  const { e, salaries, department } = g, items = await listComponents(ctx), now = today().slice(0, 7), current = salaryIn(salaries, now) ?? salaries[0], edit = can(ctx, "payroll.manage"), gratuity = (await gratuityHeld(ctx.db, ctx.companyId)).get(id);
  const name = (c: number) => items.find((i) => i.c.id === c)?.c.name;
  return (<>
    <PageHeader title={e.name} subtitle={<><span className="code">{e.code}</span>{e.designation && ` · ${e.designation}`}{department && ` · ${department}`}{e.leaveDate && ` · last day ${fmtDate(e.leaveDate)}`}{gratuity?.gt(0) && <> · gratuity set aside Rs <Money value={gratuity.toFixed(2)} /></>}</>} />
    <Card title="Salary" className="mb-4"><table className="table"><thead><tr><th>From</th><th className="num">Basic pay</th><th>Other items</th><th>Reason</th></tr></thead>
      <tbody>{salaries.map((s) => <tr key={s.id}><td>{fmtDate(s.effectiveFrom)}</td><td className="num"><Money value={s.basic} /></td><td>{s.items.length ? s.items.map((i) => <div key={i.componentId}>{name(i.componentId)} <Money value={i.amount} /></div>) : "—"}</td><td>{s.reason ?? "Starting salary"}</td></tr>)}</tbody></table>
      {edit && <details className="border-t border-line px-4 py-3"><summary className="link cursor-pointer text-[13px]">Change salary</summary><SubmitForm action={changeSalaryAction.bind(null, id)} submitLabel="Save new salary" className="mt-3">
        <SalaryFields items={items} month={nextMonth(now)} basic={current?.basic} amounts={current?.items} /><Field label="Reason" className="mt-3"><input name="reason" required className="input" placeholder="Yearly review" /></Field></SubmitForm></details>}</Card>
    {edit && <EmployeeForm lk={await formLookups(ctx)} e={e} items={items} month={now} />}
    <Files ctx={ctx} entity="employee" id={id} /><RecordHistory ctx={ctx} entity="employee" id={id} />
  </>);
}
