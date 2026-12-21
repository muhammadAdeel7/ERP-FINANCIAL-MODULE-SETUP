import { asc, eq } from "drizzle-orm";
import { fiscalYears, periods, taxPeriods } from "@/db/schema";
import { getCtx } from "@/lib/session";
import { can } from "@/domain/core/permissions";
import { Card, PageHeader, Status, fmtDate } from "@/components/ui";
import { ActionButton } from "@/components/client";
import { closePeriodAction, reopenPeriodAction } from "@/app/actions";

export default async function Periods() {
  const ctx = await getCtx();
  const fys = await ctx.db.select().from(fiscalYears).where(eq(fiscalYears.companyId, ctx.companyId)).orderBy(asc(fiscalYears.startDate));
  const ps = await ctx.db.select().from(periods).where(eq(periods.companyId, ctx.companyId)).orderBy(asc(periods.startDate));
  const tps = await ctx.db.select().from(taxPeriods).where(eq(taxPeriods.companyId, ctx.companyId));
  const tp = (pid: number, j: string) => tps.find((t) => t.periodId === pid && t.jurisdiction === j)?.status ?? "open";
  return (
    <>
      <PageHeader title="Accounting periods" subtitle="Closed periods reject all postings. Reopening needs an administrator and a logged reason." />
      {fys.map((fy) => (
        <Card key={fy.id} title={`${fy.code} · tax year ${fy.taxYear} · ${fmtDate(fy.startDate)} – ${fmtDate(fy.endDate)}`} className="mb-4">
          <table className="table">
            <thead><tr><th>Period</th><th>Dates</th><th>GL status</th><th>FBR return</th><th>SRB return</th><th></th></tr></thead>
            <tbody>{ps.filter((p) => p.fiscalYearId === fy.id).map((p) => (
              <tr key={p.id}>
                <td className="font-medium">{p.name}</td>
                <td className="text-muted">{fmtDate(p.startDate)} – {fmtDate(p.endDate)}</td>
                <td><Status value={p.status} /></td>
                <td><Status value={tp(p.id, "FBR")} /></td>
                <td><Status value={tp(p.id, "SRB")} /></td>
                <td className="text-right">
                  {p.status === "open" && can(ctx, "period.close") && <ActionButton action={closePeriodAction.bind(null, p.id)} confirm={`Close ${p.name}? No further postings will be accepted.`}>Close</ActionButton>}
                  {p.status === "closed" && can(ctx, "period.reopen") && <ActionButton action={reopenPeriodAction.bind(null, p.id)} prompt={`Reason for reopening ${p.name} (logged in the audit trail):`}>Reopen</ActionButton>}
                </td>
              </tr>))}
            </tbody>
          </table>
        </Card>))}
    </>
  );
}
