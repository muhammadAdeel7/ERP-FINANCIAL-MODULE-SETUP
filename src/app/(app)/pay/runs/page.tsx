import Link from "next/link";
import { getCtx } from "@/lib/session";
import { today } from "@/lib/lookups";
import { can } from "@/domain/core/permissions";
import { listRuns, monthName } from "@/domain/pay/runs";
import { nextMonth } from "@/domain/pay/calc";
import { D } from "@/domain/money";
import { createRunAction } from "@/app/payroll-actions";
import { SubmitForm } from "@/components/client";
import { Card, EmptyRow, Field, Money, PageHeader, Status } from "@/components/ui";

export default async function Runs() {
  const ctx = await getCtx(), rows = await listRuns(ctx), active = rows.filter((r) => !["cancelled", "reversed"].includes(r.r.status)), open = active.find((r) => r.r.status !== "posted");
  return (<>
    <PageHeader title="Monthly payroll" subtitle="Prepare each month, have a second person approve it, then pay salaries and deposit the deductions." />
    {can(ctx, "payroll.manage") && !open && <Card title="Start a month" className="mb-4"><SubmitForm action={createRunAction} submitLabel="Prepare payroll" redirectTo="/pay/runs/{id}" className="p-4"><div className="grid grid-cols-1 gap-3 md:grid-cols-3">
      <Field label="Month"><input type="month" name="month" required className="input" defaultValue={active[0] ? nextMonth(active[0].r.month) : today().slice(0, 7)} /></Field><Field label="Posting date (blank = last day of the month)"><input type="date" name="journalDate" className="input" /></Field></div></SubmitForm></Card>}
    <Card><div className="overflow-x-auto"><table className="table"><thead><tr><th>Payroll</th><th>Month</th><th className="num">People</th><th className="num">Gross pay</th><th className="num">Net pay</th><th className="num">Still to pay</th><th>Prepared by</th><th>Status</th></tr></thead>
      <tbody>{rows.length === 0 && <EmptyRow cols={8}>No payroll yet. Add employees, then start the first month.</EmptyRow>}{rows.map(({ r, by, people, gross, net, unpaid }) => <tr key={r.id}><td><Link className="link code" href={`/pay/runs/${r.id}`}>{r.number}</Link></td><td>{monthName(r.month)}</td><td className="num">{people}</td><td className="num"><Money value={gross} /></td><td className="num"><Money value={net} /></td><td className="num">{r.status === "posted" ? D(unpaid).isZero() ? "Paid" : <Money value={unpaid} /> : "—"}</td><td>{by}</td><td><Status value={r.status} /></td></tr>)}</tbody></table></div></Card>
  </>);
}
