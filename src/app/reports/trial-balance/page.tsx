import Link from "next/link";
import { getCtx } from "@/lib/session";
import { formLookups } from "@/lib/lookups";
import { trialBalance } from "@/domain/reports";
import { Card, Money, Notice, PageHeader } from "@/components/ui";

export default async function TB({ searchParams }: { searchParams: Promise<{ from?: string; to?: string; loc?: string; dept?: string }> }) {
  const sp = await searchParams;
  const ctx = await getCtx();
  const lk = await formLookups(ctx);
  const from = sp.from ?? "2026-07-01", to = sp.to ?? "2027-06-30";
  const tb = await trialBalance(ctx, from, to, { locationId: sp.loc ? Number(sp.loc) : null, departmentId: sp.dept ? Number(sp.dept) : null });
  const qs = new URLSearchParams({ from, to, ...(sp.loc ? { loc: sp.loc } : {}), ...(sp.dept ? { dept: sp.dept } : {}) }).toString();
  return (<>
    <PageHeader title="Trial balance" subtitle="Opening, movement and closing per natural account, from posted journals only." actions={<Link className="btn" href={`/export/trial-balance?${qs}`}>Export CSV</Link>} />
    <form className="mb-4 flex flex-wrap items-end gap-2">
      <label><span className="label">From</span><input type="date" name="from" defaultValue={from} className="input" /></label>
      <label><span className="label">To</span><input type="date" name="to" defaultValue={to} className="input" /></label>
      <label><span className="label">Location</span><select name="loc" defaultValue={sp.loc ?? ""} className="select"><option value="">All</option>{lk.locations.map((l) => <option key={l.id} value={l.id}>{l.code}</option>)}</select></label>
      <label><span className="label">Department</span><select name="dept" defaultValue={sp.dept ?? ""} className="select"><option value="">All</option>{lk.departments.map((d) => <option key={d.id} value={d.id}>{d.code}</option>)}</select></label>
      <button className="btn">Run</button>
    </form>
    {!tb.balanced && !sp.loc && !sp.dept && <div className="mb-3"><Notice tone="bad">Trial balance does not balance. This should be impossible — investigate immediately.</Notice></div>}
    <Card><table className="table">
      <thead><tr><th>Code</th><th>Account</th><th className="num">Opening</th><th className="num">Debit</th><th className="num">Credit</th><th className="num">Closing Dr</th><th className="num">Closing Cr</th></tr></thead>
      <tbody>{tb.lines.map((l) => <tr key={l.id}><td className="code">{l.code}</td><td><Link className="link" href={`/gl/accounts/${l.id}?from=${from}&to=${to}`}>{l.name}</Link></td>
        <td className="num"><Money value={l.opening} blankZero /></td><td className="num"><Money value={l.periodDr} blankZero /></td><td className="num"><Money value={l.periodCr} blankZero /></td>
        <td className="num"><Money value={l.closingDr} blankZero /></td><td className="num"><Money value={l.closingCr} blankZero /></td></tr>)}</tbody>
      <tfoot><tr><td colSpan={3}>Total {tb.balanced ? "· balanced" : ""}</td><td className="num"><Money value={tb.totals.periodDr} /></td><td className="num"><Money value={tb.totals.periodCr} /></td><td className="num"><Money value={tb.totals.closingDr} /></td><td className="num"><Money value={tb.totals.closingCr} /></td></tr></tfoot>
    </table></Card>
  </>);
}
