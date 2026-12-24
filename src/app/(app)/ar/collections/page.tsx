import Link from "next/link";
import { getCtx } from "@/lib/session";
import { today } from "@/lib/lookups";
import { creditOverview } from "@/domain/credit";
import { D } from "@/domain/money";
import { Badge, Card, EmptyRow, Money, PageHeader, Stat, fmtDate } from "@/components/ui";

const TONE = { A: "good", B: "info", C: "warn", D: "bad" } as const;

export default async function Collections() {
  const ctx = await getCtx(), o = await creditOverview(ctx, today());
  return (<>
    <PageHeader title="Collections" subtitle="Who owes money, how late it is and what they said. The most overdue customers come first." />
    <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4"><Stat label="Owed by customers" value={<Money value={o.aging.total} />} /><Stat label="Overdue" value={<Money value={o.overdue} />} /><Stat label="More than 90 days late" value={<Money value={o.aging.totals["90+"]} />} /><Stat label="Broken promises" value={o.brokenPromises.length} /></div>
    <Card><div className="overflow-x-auto"><table className="table"><thead><tr><th>Customer</th><th>Risk</th><th className="num">Owed</th><th className="num">Overdue</th><th className="num">Over 90 days</th><th className="num">Credit limit used</th><th className="num">Usually pays</th><th>Next promise</th><th>Last contact</th></tr></thead>
      <tbody>{o.rows.length === 0 && <EmptyRow cols={9}>No customer owes anything.</EmptyRow>}{o.rows.map((r) => <tr key={r.party.id}><td><Link className="link" href={`/ar/collections/${r.party.id}`}>{r.party.legalName}</Link> {r.party.onHold && <Badge tone="bad">on hold</Badge>} {r.disputes > 0 && <Badge tone="warn">disputed</Badge>}</td>
        <td><Badge tone={TONE[r.grade as "A"]}>{r.grade}</Badge> <span className="text-[12px] text-muted">{r.score}</span></td><td className="num"><Money value={r.total} /></td><td className={`num ${D(r.overdue).gt(0) ? "text-bad" : ""}`}><Money value={r.overdue} blankZero /></td><td className="num"><Money value={r.over90} blankZero /></td><td className="num">{r.limitUse == null ? "No limit" : `${Math.round(r.limitUse)}%`}</td>
        <td className="num">{r.avgDaysLate > 0 ? `${r.avgDaysLate} days late` : "On time"}</td><td>{r.openPromise ? <><Money value={r.openPromise.amount} /> by {fmtDate(r.openPromise.promiseDate)}</> : r.broken ? <Badge tone="bad">{r.broken} broken</Badge> : "—"}</td><td>{fmtDate(r.lastContact) || "Never"}</td></tr>)}</tbody></table></div></Card>
    <p className="mt-3 text-[12.5px] text-muted">Risk runs from A (pays well) to D (high risk). The score out of 100 falls with the share overdue, days usually late, broken promises, credit limit use and anything over 90 days.</p>
  </>);
}
