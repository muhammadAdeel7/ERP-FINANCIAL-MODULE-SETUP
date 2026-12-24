import { asc, eq } from "drizzle-orm";
import { periods } from "@/db/schema";
import { getCtx } from "@/lib/session";
import { today } from "@/lib/lookups";
import { can } from "@/domain/core/permissions";
import { reconciliations } from "@/domain/close";
import { currentPeriod } from "@/domain/dashboard";
import { D } from "@/domain/money";
import { reviewReconAction, signReconAction } from "@/app/enterprise-actions";
import { ActionButton } from "@/components/client";
import { Badge, Card, EmptyRow, Field, Money, PageHeader, fmtDate } from "@/components/ui";

export default async function Reconciliations({ searchParams }: { searchParams: Promise<{ period?: string }> }) {
  const ctx = await getCtx(), all = await ctx.db.select().from(periods).where(eq(periods.companyId, ctx.companyId)).orderBy(asc(periods.startDate));
  const want = Number((await searchParams).period), pid = all.find((p) => p.id === want)?.id ?? (await currentPeriod(ctx, today())).id, r = await reconciliations(ctx, pid), prep = can(ctx, "close.manage"), rev = can(ctx, "close.review");
  return (<>
    <PageHeader title={`Reconciliations at ${fmtDate(r.period.endDate)}`} subtitle="The ledger beside the detail behind it. One person prepares each line and another reviews it; if the figures change afterwards, it has to be signed again." />
    <form className="mb-4 flex items-end gap-2"><Field label="Month"><select name="period" className="select" defaultValue={pid}>{all.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field><button className="btn">Show</button></form>
    <Card><div className="overflow-x-auto"><table className="table"><thead><tr><th>Area</th><th>Compared with</th><th className="num">Ledger</th><th className="num">Detail</th><th className="num">Difference</th><th>Sign-off</th><th /></tr></thead>
      <tbody>{r.rows.length === 0 && <EmptyRow cols={7}>Nothing to reconcile at this date.</EmptyRow>}{r.rows.map((x) => { const off = !D(x.difference).isZero(); return <tr key={x.area}><td className="font-medium">{x.label}</td><td className="text-muted">{x.source}</td><td className="num"><Money value={x.ledger} /></td><td className="num">{x.unproven ? "—" : <Money value={x.subledger} />}</td><td className={`num ${off ? "text-bad" : ""}`}>{x.unproven ? "—" : <Money value={x.difference} />}</td>
        <td className="max-w-[280px] text-[12.5px]">{x.signoff ? <><Badge tone={x.signoff.reviewedAt ? "good" : "info"}>{x.signoff.reviewedAt ? "reviewed" : "prepared"}</Badge> {x.signoff.preparedName}{x.signoff.reviewedName && `, reviewed by ${x.signoff.reviewedName}`}{x.signoff.explanation && <div className="text-muted">{x.signoff.explanation}</div>}</> : x.stale ? <Badge tone="warn">changed since signed</Badge> : off ? <Badge tone="warn">needs explaining</Badge> : x.unproven ? <Badge tone="warn">nothing to compare with</Badge> : <span className="text-muted">Agrees, not signed</span>}</td>
        <td className="text-right">{!x.signoff && prep && (x.unproven ? <ActionButton action={signReconAction.bind(null, pid, x.area)} prompt="How was this balance checked? For example, the cash count and who did it:">Record count and sign</ActionButton> : off ? <ActionButton action={signReconAction.bind(null, pid, x.area)} prompt="Explain the difference (at least 10 characters):">Explain and sign</ActionButton> : <ActionButton action={signReconAction.bind(null, pid, x.area, undefined)}>Sign</ActionButton>)}{x.signoff && !x.signoff.reviewedAt && rev && x.signoff.preparedBy !== ctx.userId && <ActionButton variant="primary" action={reviewReconAction.bind(null, pid, x.area)}>Review</ActionButton>}</td></tr>; })}</tbody></table></div></Card>
  </>);
}
