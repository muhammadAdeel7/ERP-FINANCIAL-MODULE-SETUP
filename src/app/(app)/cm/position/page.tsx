import Link from "next/link";
import { getCtx } from "@/lib/session";
import { today } from "@/lib/lookups";
import { bankReconciliation, cashPosition } from "@/domain/cm/cash";
import { D, sum } from "@/domain/money";
import { Badge, Card, Money, PageHeader, fmtDate } from "@/components/ui";

export default async function Position({ searchParams }: { searchParams: Promise<{ asOf?: string; bank?: string }> }) {
  const ctx = await getCtx();
  const sp = await searchParams;
  const asOf = sp.asOf ?? today();
  const pos = await cashPosition(ctx, asOf);
  const bankId = Number(sp.bank ?? pos[0]?.bank.id);
  const rec = bankId ? await bankReconciliation(ctx, bankId, asOf) : null;
  const row = (label: string, v: string, strong = false) => <tr><td className={strong ? "font-semibold" : ""}>{label}</td><td className={`num ${strong ? "font-semibold" : ""}`}><Money value={v} /></td></tr>;
  return (
    <>
      <PageHeader title="Cash position and bank reconciliation" subtitle="Ledger balance of every bank and cash account, and the reconciliation of each to its latest bank statement." />
      <form className="mb-4 flex items-end gap-3"><label><span className="label">As of</span><input type="date" name="asOf" defaultValue={asOf} className="input" /></label><input type="hidden" name="bank" value={bankId || ""} /><button className="btn">Run</button></form>
      <Card title="Cash position">
        <table className="table">
          <thead><tr><th>Account</th><th>GL</th><th>Last statement</th><th className="num">Statement balance</th><th className="num">Ledger balance</th><th>Open statement lines</th><th></th></tr></thead>
          <tbody>{pos.map((p) => <tr key={p.bank.id} className={p.bank.id === bankId ? "bg-brand-soft/40" : ""}><td>{p.bank.name}</td><td className="code">{p.glCode}</td>
            <td>{p.lastStatement ? <Link className="link" href={`/cm/statements/${p.lastStatement.id}`}>{p.lastStatement.statementNo} · {fmtDate(p.lastStatement.statementDate)}</Link> : <span className="text-muted">none</span>}</td>
            <td className="num">{p.lastStatement ? <Money value={p.lastStatement.closingBalance} /> : ""}</td><td className="num"><Money value={p.book} /></td>
            <td>{p.unreconciled ? <Badge tone="warn">{p.unreconciled}</Badge> : <Badge tone="good">0</Badge>}</td><td><Link className="link" href={`?asOf=${asOf}&bank=${p.bank.id}`}>Reconciliation</Link></td></tr>)}</tbody>
          <tfoot><tr><td colSpan={4}>Total of these accounts</td><td className="num"><Money value={sum(pos.map((p) => p.book)).toFixed(2)} /></td><td colSpan={2}></td></tr></tfoot>
        </table>
      </Card>
      {rec && (
        <Card className="mt-4" title={`Bank reconciliation statement — ${rec.bank.name} at ${fmtDate(asOf)}`}
          actions={D(rec.difference).isZero() ? <Badge tone="good">reconciled</Badge> : <Badge tone="bad">difference <Money value={rec.difference} /></Badge>}>
          <div className="grid grid-cols-1 gap-0 md:grid-cols-2">
            <table className="table border-r border-line">
              <tbody>
                {row(`Balance per bank statement${rec.lastStatement ? ` (${rec.lastStatement.statementNo})` : " (no statement)"}`, rec.statementBalance)}
                {row(`Add: deposits in transit (${rec.depositsInTransit.length})`, sum(rec.depositsInTransit.map((d) => d.amount)).toFixed(2))}
                {row(`Less: unpresented payments (${rec.unpresented.length})`, sum(rec.unpresented.map((d) => d.amount)).toFixed(2))}
                {row("Adjusted bank balance", rec.adjustedBank, true)}
              </tbody>
            </table>
            <table className="table">
              <tbody>
                {row("Balance per ledger", rec.bookBalance)}
                {row(`Add: receipts on statement, not in ledger (${rec.stmtReceipts.length})`, sum(rec.stmtReceipts.map((s) => s.l.amount)).toFixed(2))}
                {row(`Less: charges on statement, not in ledger (${rec.stmtCharges.length})`, sum(rec.stmtCharges.map((s) => s.l.amount)).toFixed(2))}
                {row("Adjusted ledger balance", rec.adjustedBook, true)}
              </tbody>
            </table>
          </div>
          {[...rec.depositsInTransit, ...rec.unpresented].length > 0 && (
            <table className="table border-t border-line"><thead><tr><th>Uncleared ledger item</th><th>Date</th><th>Journal</th><th className="num">Amount</th></tr></thead>
              <tbody>{[...rec.depositsInTransit, ...rec.unpresented].map((b) => <tr key={b.id}><td>{b.description}</td><td>{fmtDate(b.date)}</td><td><Link className="link code" href={`/gl/journals/${b.journalId}`}>{b.number}</Link></td><td className="num"><Money value={b.amount} /></td></tr>)}</tbody></table>)}
        </Card>
      )}
    </>
  );
}
