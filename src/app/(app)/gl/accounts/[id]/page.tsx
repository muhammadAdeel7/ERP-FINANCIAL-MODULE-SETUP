import Link from "next/link";
import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { accounts } from "@/db/schema";
import { getCtx } from "@/lib/session";
import { accountLedger } from "@/domain/reports";
import { Card, Empty, Money, PageHeader, fmtDate } from "@/components/ui";

export default async function Ledger({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ from?: string; to?: string }> }) {
  const id = Number((await params).id);
  const sp = await searchParams;
  const from = sp.from ?? "2026-07-01", to = sp.to ?? "2027-06-30";
  const ctx = await getCtx();
  const [acc] = await ctx.db.select().from(accounts).where(and(eq(accounts.id, id), eq(accounts.companyId, ctx.companyId)));
  if (!acc) notFound();
  const l = await accountLedger(ctx, id, from, to);
  return (
    <>
      <PageHeader title={`${acc.code} · ${acc.name}`} subtitle={`${acc.category} · normal balance ${acc.normalBalance.toUpperCase()}${acc.taxTag ? ` · tax tag ${acc.taxTag}` : ""}`} />
      <form className="mb-3 flex items-end gap-2">
        <label><span className="label">From</span><input type="date" name="from" defaultValue={from} className="input" /></label>
        <label><span className="label">To</span><input type="date" name="to" defaultValue={to} className="input" /></label>
        <button className="btn">Apply</button>
      </form>
      <Card>
        {l.lines.length === 0 ? <Empty>No postings in this range. Opening balance <Money value={l.opening} />.</Empty> : (
          <table className="table">
            <thead><tr><th>Date</th><th>Journal</th><th>Document</th><th>Party</th><th>Description</th><th className="num">Debit</th><th className="num">Credit</th><th className="num">Balance</th></tr></thead>
            <tbody>
              <tr><td colSpan={7} className="text-muted">Opening balance</td><td className="num"><Money value={l.opening} /></td></tr>
              {l.lines.map((r) => (
                <tr key={r.line.id}>
                  <td className="whitespace-nowrap">{fmtDate(r.journal.journalDate)}</td>
                  <td><Link className="link code" href={`/gl/journals/${r.journal.id}`}>{r.journal.number}</Link></td>
                  <td className="code text-muted">{r.journal.sourceDocNo}</td>
                  <td>{r.party}</td>
                  <td className="text-muted">{r.line.description ?? r.journal.description}</td>
                  <td className="num"><Money value={r.line.debit} blankZero /></td>
                  <td className="num"><Money value={r.line.credit} blankZero /></td>
                  <td className="num"><Money value={r.balance} /></td>
                </tr>))}
            </tbody>
            <tfoot><tr><td colSpan={7}>Closing balance</td><td className="num"><Money value={l.closing} /></td></tr></tfoot>
          </table>)}
      </Card>
    </>
  );
}
