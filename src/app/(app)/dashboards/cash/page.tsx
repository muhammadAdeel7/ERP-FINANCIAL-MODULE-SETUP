import Link from "next/link";
import { getCtx } from "@/lib/session";
import { fiscalContext, monthlyCashFlow } from "@/domain/analytics";
import { cashPosition } from "@/domain/cm/cash";
import { D, sum } from "@/domain/money";
import { BarList, ColumnChart, LineChart, SERIES } from "@/components/charts";
import { Badge } from "@/components/ui";
import { Kpi, Panel, shortMonth } from "../kpi";

export default async function Cash() {
  const ctx = await getCtx();
  const fc = await fiscalContext(ctx);
  const ids = fc.elapsed.map((p) => p.id);
  const [cf, pos] = await Promise.all([monthlyCashFlow(ctx, ids), cashPosition(ctx, fc.period.endDate)]);
  const labels = fc.elapsed.map((p) => shortMonth(p.name));
  const total = sum(pos.map((p) => p.book));
  const ytdIn = sum(cf.map((c) => c.inflow)), ytdOut = sum(cf.map((c) => c.outflow));
  let run = D(0);
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label="Cash and bank" value={total.toFixed(2)} href="/cm/position" /><Kpi label="Money in, year to date" value={ytdIn.toFixed(2)} />
        <Kpi label="Money out, year to date" value={ytdOut.toFixed(2)} /><Kpi label="Accounts with unreconciled lines" value={String(pos.filter((p) => p.unreconciled > 0).length)} money={false} href="/cm/statements" />
      </div>
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Panel title="Money in and out by month" subtitle="Transfers between own accounts excluded">
          <ColumnChart labels={labels} series={[{ name: "Money in", values: cf.map((m) => Number(m.inflow)), color: SERIES[2] }, { name: "Money out", values: cf.map((m) => Number(m.outflow)), color: SERIES[1] }]} />
        </Panel>
        <Panel title="Net cash movement, cumulative" subtitle="Running total of money in less money out this fiscal year">
          <LineChart labels={labels} series={[{ name: "Cumulative net cash flow", values: cf.map((m) => (run = run.plus(m.net)).toNumber()) }]} />
        </Panel>
        <Panel title="Balance by account" subtitle={`Ledger balances at ${fc.period.name}`}>
          <BarList items={pos.map((p) => ({ label: p.bank.name, value: Number(p.book), note: p.lastStatement ? `Last statement ${p.lastStatement.statementNo}` : "No statement yet" }))} />
        </Panel>
        <Panel title="Reconciliation status">
          <table className="table"><thead><tr><th>Account</th><th>Last statement</th><th>Open lines</th></tr></thead>
            <tbody>{pos.map((p) => <tr key={p.bank.id}><td><Link className="link" href={`/cm/position?bank=${p.bank.id}`}>{p.bank.name}</Link></td><td>{p.lastStatement?.statementNo ?? <span className="text-muted">none</span>}</td>
              <td>{p.unreconciled ? <Badge tone="warn">{p.unreconciled}</Badge> : <Badge tone="good">0</Badge>}</td></tr>)}</tbody></table>
        </Panel>
      </div>
    </div>
  );
}
