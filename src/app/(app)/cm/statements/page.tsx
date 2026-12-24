import Link from "next/link";
import { getCtx } from "@/lib/session";
import { listStatements } from "@/domain/cm/cash";
import { autoReconcileAllAction } from "@/app/actions";
import { ActionButton } from "@/components/client";
import { Badge, Card, Empty, Money, PageHeader, fmtDate } from "@/components/ui";

export default async function Statements() {
  const ctx = await getCtx();
  const rows = await listStatements(ctx);
  return (
    <>
      <PageHeader title="Bank statements" subtitle="Statements entered or imported from the bank. Each is reconciled automatically when saved: lines are matched to the ledger by amount, date and reference, and bank charges and profit are booked. Anything left over is for you to match."
        actions={<>{rows.some((r) => r.open > 0) && <ActionButton action={autoReconcileAllAction}>Auto-reconcile all</ActionButton>}
          <Link className="btn btn-primary" href="/cm/statements/new">Enter or import statement</Link></>} />
      <Card>{rows.length === 0 ? <Empty>No statements yet.</Empty> : (
        <table className="table">
          <thead><tr><th>Bank</th><th>Statement</th><th>Date</th><th className="num">Opening</th><th className="num">Closing</th><th className="num">Lines</th><th>Reconciliation</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.s.id}><td>{r.bank}</td><td><Link className="link code" href={`/cm/statements/${r.s.id}`}>{r.s.statementNo}</Link></td><td>{fmtDate(r.s.statementDate)}</td>
            <td className="num"><Money value={r.s.openingBalance} /></td><td className="num"><Money value={r.s.closingBalance} /></td><td className="num">{r.lines}</td>
            <td>{r.open === 0 ? <Badge tone="good">reconciled</Badge> : <Badge tone="warn">{r.open} open</Badge>}</td></tr>)}</tbody>
        </table>)}</Card>
    </>
  );
}
