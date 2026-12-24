import Link from "next/link";
import { getCtx } from "@/lib/session";
import { today } from "@/lib/lookups";
import { can } from "@/domain/core/permissions";
import { listEmployees } from "@/domain/pay/people";
import { salaryIn } from "@/domain/pay/calc";
import { D, sum } from "@/domain/money";
import { Badge, Card, EmptyRow, Money, PageHeader, fmtDate } from "@/components/ui";

export default async function Employees({ searchParams }: { searchParams: Promise<{ left?: string }> }) {
  const ctx = await getCtx(), showLeft = (await searchParams).left === "1", now = today(), all = await listEmployees(ctx), rows = all.filter((r) => showLeft || !r.e.leaveDate || r.e.leaveDate >= now);
  return (<>
    <PageHeader title="Employees" subtitle="Everyone on the payroll, with their pay this month." actions={can(ctx, "payroll.manage") && <Link className="btn btn-primary" href="/pay/employees/new">New employee</Link>} />
    <nav className="mb-4 text-[13px]">{showLeft ? <Link className="link" href="/pay/employees">Hide people who have left</Link> : <Link className="link" href="?left=1">Show people who have left</Link>}</nav>
    <Card><div className="overflow-x-auto"><table className="table"><thead><tr><th>Number</th><th>Name</th><th>Job title</th><th>Department</th><th>Joined</th><th className="num">Basic pay</th><th className="num">Other pay</th><th /></tr></thead>
      <tbody>{rows.length === 0 && <EmptyRow cols={8}>No employees yet. Add the first one to start payroll.</EmptyRow>}{rows.map(({ e, department, salaries }) => { const s = salaryIn(salaries, now.slice(0, 7)) ?? salaries.at(-1); return <tr key={e.id}>
        <td><Link className="link code" href={`/pay/employees/${e.id}`}>{e.code}</Link></td><td>{e.name}</td><td>{e.designation ?? "—"}</td><td>{department ?? "—"}</td><td>{fmtDate(e.joinDate)}</td><td className="num"><Money value={s?.basic} /></td><td className="num"><Money value={D(sum((s?.items ?? []).map((i) => i.amount))).toFixed(2)} blankZero /></td>
        <td>{e.leaveDate && <Badge tone={e.leaveDate < now ? "neutral" : "warn"}>{e.leaveDate < now ? "left" : "leaving"} {fmtDate(e.leaveDate)}</Badge>}{!e.iban && <span className="text-[12.5px] text-muted"> No bank account</span>}</td></tr>; })}</tbody></table></div></Card>
  </>);
}
