import Link from "next/link";
import { getCtx } from "@/lib/session";
import { can } from "@/domain/core/permissions";
import { listClaims } from "@/domain/expenses";
import { D, sum } from "@/domain/money";
import { Card, EmptyRow, Money, PageHeader, Stat, Status, fmtDate } from "@/components/ui";

export default async function Claims() {
  const ctx = await getCtx(), rows = await listClaims(ctx), owed = rows.filter((r) => r.c.status === "approved");
  return (<>
    <PageHeader title="Expense claims" subtitle="Money staff spent for the company: entered, approved by someone else, then paid back." actions={can(ctx, "expense.enter") && <Link className="btn btn-primary" href="/ap/expenses/new">New claim</Link>} />
    <div className="mb-4 grid grid-cols-1 gap-3 md:grid-cols-2"><Stat label="Waiting for approval" value={rows.filter((r) => r.c.status === "submitted").length} /><Stat label="Approved, to be paid" value={<Money value={sum(owed.map((r) => D(r.c.total).minus(r.c.advanceUsed))).toFixed(2)} />} hint={`${owed.length} claim(s)`} /></div>
    <Card><table className="table"><thead><tr><th>Claim</th><th>Employee</th><th>Purpose</th><th>Date</th><th className="num">Total</th><th>Entered by</th><th>Status</th></tr></thead><tbody>{rows.length === 0 && <EmptyRow cols={7}>No expense claims yet.</EmptyRow>}
      {rows.map(({ c, by }) => <tr key={c.id}><td><Link className="link code" href={`/ap/expenses/${c.id}`}>{c.number}</Link></td><td>{c.employee}</td><td>{c.purpose}</td><td>{fmtDate(c.claimDate)}</td><td className="num"><Money value={c.total} /></td><td>{by}</td><td><Status value={c.status} /></td></tr>)}</tbody></table></Card>
  </>);
}
