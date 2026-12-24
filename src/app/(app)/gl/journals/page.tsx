import { AddMany } from "@/components/add-many";
import Link from "next/link";
import { and, desc, eq, sql } from "drizzle-orm";
import { journalLines, journals, users } from "@/db/schema";
import { getCtx } from "@/lib/session";
import { Card, Empty, Money, PageHeader, Status, fmtDate } from "@/components/ui";

const FILTERS = [["", "All"], ["pending_approval", "Pending approval"], ["approved", "Approved"], ["draft", "Draft"], ["posted", "Posted"], ["reversed", "Reversed"]];

export default async function Journals({ searchParams }: { searchParams: Promise<{ status?: string; source?: string }> }) {
  const { status, source } = await searchParams;
  const ctx = await getCtx();
  const rows = await ctx.db.select({
    j: journals, by: users.name,
    amount: sql<string>`(select coalesce(sum(debit),0) from ${journalLines} where ${journalLines.journalId} = ${journals.id})`,
  }).from(journals).innerJoin(users, eq(users.id, journals.createdBy))
    .where(and(eq(journals.companyId, ctx.companyId), status ? eq(journals.status, status as never) : undefined, source ? eq(journals.source, source as never) : undefined))
    .orderBy(desc(journals.journalDate), desc(journals.id)).limit(300);
  return (
    <>
      <PageHeader title="Journals" subtitle="Every ledger entry, from manual journals and from AR, AP, cash and tax documents."
        actions={<><Link className="btn btn-primary" href="/gl/journals/new">New journal</Link><AddMany kind="journals" /></>} />
      <div className="mb-3 flex flex-wrap gap-1.5">
        {FILTERS.map(([v, l]) => <Link key={v} href={v ? `?status=${v}` : "?"} className={`btn !py-1 ${status === v || (!status && !v) ? "!border-brand !text-brand" : ""}`}>{l}</Link>)}
      </div>
      <Card>
        {rows.length === 0 ? <Empty>No journals yet.</Empty> : (
          <table className="table">
            <thead><tr><th>Number</th><th>Date</th><th>Source</th><th>Description</th><th>Prepared by</th><th>Status</th><th className="num">Amount</th></tr></thead>
            <tbody>{rows.map(({ j, by, amount }) => (
              <tr key={j.id}>
                <td><Link className="link code" href={`/gl/journals/${j.id}`}>{j.number}</Link></td>
                <td className="whitespace-nowrap">{fmtDate(j.journalDate)}</td>
                <td className="uppercase text-muted text-[12px]">{j.source}</td>
                <td className="max-w-[420px] truncate">{j.description}</td>
                <td className="text-muted">{by}</td>
                <td><Status value={j.status} /></td>
                <td className="num"><Money value={amount} /></td>
              </tr>))}
            </tbody>
          </table>)}
      </Card>
    </>
  );
}
