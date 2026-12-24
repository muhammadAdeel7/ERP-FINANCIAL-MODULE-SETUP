import Link from "next/link";
import { notFound } from "next/navigation";
import { getCtx } from "@/lib/session";
import { formLookups } from "@/lib/lookups";
import { getStatement } from "@/domain/cm/cash";
import { autoReconcileAction, createEntryAction, matchLineAction, unmatchLineAction } from "@/app/actions";
import { ActionButton, SubmitForm } from "@/components/client";
import { Badge, Card, Money, PageHeader, fmtDate } from "@/components/ui";

export default async function StatementDetail({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await getCtx();
  const { id } = await params;
  const st = await getStatement(ctx, Number(id));
  if (!st) notFound();
  const lk = await formLookups(ctx);
  const bookById = new Map(st.book.map((b) => [b.id, b]));
  const open = st.lines.filter((l) => l.l.status === "unreconciled").length;
  const entryAccounts = lk.accounts.filter((a) => !a.isControl && a.id !== st.bank.glAccountId);
  return (
    <>
      <PageHeader title={`Statement ${st.s.statementNo}`} subtitle={<>{st.bank.name} · {fmtDate(st.s.statementDate)} · opening <Money value={st.s.openingBalance} /> · closing <Money value={st.s.closingBalance} /> · {open === 0 ? <Badge tone="good">fully reconciled</Badge> : <Badge tone="warn">{open} line(s) open</Badge>}</>}
        actions={<><Link className="btn" href="/cm/statements">All statements</Link>{open > 0 && <ActionButton variant="primary" action={autoReconcileAction.bind(null, st.s.id)}>Auto-reconcile</ActionButton>}</>} />
      <Card title="Statement lines">
        <table className="table">
          <thead><tr><th>#</th><th>Date</th><th>Description</th><th>Reference</th><th className="num">Amount</th><th>Status</th><th>Ledger match / action</th></tr></thead>
          <tbody>{st.lines.map(({ l, jNumber, jId }) => {
            const cands = (st.suggestions[l.id] ?? []).map((cid) => bookById.get(cid)!).filter(Boolean);
            return (
              <tr key={l.id}>
                <td>{l.lineNo}</td><td>{fmtDate(l.txnDate)}</td><td>{l.description}</td><td className="code">{l.reference}</td><td className="num"><Money value={l.amount} /></td>
                <td>{l.status === "reconciled" ? <Badge tone="good">reconciled</Badge> : <Badge tone="warn">open</Badge>}</td>
                <td className="min-w-[360px]">
                  {l.status === "reconciled" ? (
                    <span className="flex items-center gap-3"><Link className="link code" href={`/gl/journals/${jId}`}>{jNumber}</Link>{l.createdJournalId ? <span className="text-[12px] text-muted">entry created here</span> : <ActionButton action={unmatchLineAction.bind(null, l.id)}>Unmatch</ActionButton>}</span>
                  ) : (
                    <div className="space-y-2">
                      {cands.length > 0 && <div className="flex flex-wrap gap-2">{cands.map((c) => (
                        <ActionButton key={c.id} action={matchLineAction.bind(null, l.id, c.id)}>Match {c.number} · {fmtDate(c.date)}</ActionButton>))}</div>}
                      <details className="text-[12.5px]"><summary className="cursor-pointer text-brand">{cands.length ? "Or create an entry" : "No ledger match — create an entry (bank charges, profit…)"}</summary>
                        <SubmitForm action={createEntryAction.bind(null, l.id)} submitLabel="Post entry and reconcile" className="mt-2">
                          <div className="grid grid-cols-2 gap-2">
                            <select name="accountId" className="select" defaultValue={lk.accounts.find((a) => a.code === (Number(l.amount) < 0 ? "6290" : "7000"))?.id}>{entryAccounts.map((a) => <option key={a.id} value={a.id}>{a.code} · {a.name}</option>)}</select>
                            <select name="departmentId" className="select" defaultValue={lk.departments.find((d) => d.code === "FIN")?.id}><option value="">No department</option>{lk.departments.map((d) => <option key={d.id} value={d.id}>{d.code}</option>)}</select>
                          </div>
                        </SubmitForm>
                      </details>
                    </div>
                  )}
                </td>
              </tr>);
          })}</tbody>
        </table>
      </Card>
      <Card className="mt-4" title={`Uncleared ledger lines on ${st.bank.name}`}>
        {st.book.length === 0 ? <div className="px-4 py-4 text-[13px] text-muted">Every ledger line on this account is matched.</div> : (
          <table className="table"><thead><tr><th>Date</th><th>Journal</th><th>Description</th><th>Party</th><th className="num">Amount</th></tr></thead>
            <tbody>{st.book.map((b) => <tr key={b.id}><td>{fmtDate(b.date)}</td><td><Link className="link code" href={`/gl/journals/${b.journalId}`}>{b.number}</Link></td><td>{b.description}</td><td>{b.party}</td><td className="num"><Money value={b.amount} /></td></tr>)}</tbody></table>)}
      </Card>
    </>
  );
}
