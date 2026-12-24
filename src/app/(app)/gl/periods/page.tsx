import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { fiscalYears, periods, taxPeriods } from "@/db/schema";
import { getCtx } from "@/lib/session";
import { can } from "@/domain/core/permissions";
import { listApprovals } from "@/domain/approvals";
import { Card, Notice, PageHeader, Status, fmtDate } from "@/components/ui";
import { ActionButton } from "@/components/client";
import { addEarlierYearsAction, closeYearMonthsAction, openAllPeriodsAction } from "@/app/enterprise-actions";
import { requestPeriodCloseAction, requestPeriodReopenAction } from "@/app/actions";

export default async function Periods() {
  const ctx = await getCtx();
  const [fys, ps, tps, pending] = await Promise.all([
    ctx.db.select().from(fiscalYears).where(eq(fiscalYears.companyId, ctx.companyId)).orderBy(asc(fiscalYears.startDate)),
    ctx.db.select().from(periods).where(eq(periods.companyId, ctx.companyId)).orderBy(asc(periods.startDate)),
    ctx.db.select().from(taxPeriods).where(eq(taxPeriods.companyId, ctx.companyId)),
    listApprovals(ctx, { status: "pending" }),
  ]);
  const tp = (pid: number, j: string) => tps.find((t) => t.periodId === pid && t.jurisdiction === j)?.status ?? "open";
  const waiting = (pid: number) => pending.find((x) => x.r.periodId === pid && x.r.kind !== "tax_unlock");
  const canAsk = can(ctx, "period.request"), admin = can(ctx, "period.reopen") && can(ctx, "yearend.close"), shut = ps.some((p) => p.status === "closed"), now = new Date().toISOString().slice(0, 10);
  return (
    <>
      <PageHeader title="Accounting periods" subtitle="A closed period accepts no postings. Closing or reopening one needs an administrator's approval." actions={admin && <>
        <ActionButton action={addEarlierYearsAction} prompt="How many earlier years do you want to add? Their months start open. (1 to 10)" promptDefault="5">Add earlier years</ActionButton>
        {shut && <ActionButton action={openAllPeriodsAction} prompt="Open every closed month. Why? (at least 10 characters, kept in the change history)" promptDefault="Entering records from earlier years">Open all months</ActionButton>}</>} />
      <div className="mb-4"><Notice tone="info">
        Ask to close or reopen a period here. The change happens once an administrator approves it in <Link className="link" href="/approvals">Approvals</Link>.
        {!canAsk && " Your role can view periods but not ask for changes."}
      </Notice></div>
      {fys.map((fy) => (
        <Card key={fy.id} title={`${fy.code}, tax year ${fy.taxYear}: ${fmtDate(fy.startDate)} to ${fmtDate(fy.endDate)}`} className="mb-4"
          actions={admin && ps.some((p) => p.fiscalYearId === fy.id && p.status === "open" && p.endDate < now) && <ActionButton action={closeYearMonthsAction.bind(null, fy.id)} confirm={`Close every month of ${fy.code} that has ended? Nothing can be entered in them after that.`}>Close ended months</ActionButton>}>
          <table className="table">
            <thead><tr><th>Period</th><th>Dates</th><th>Ledger</th><th>FBR return</th><th>SRB return</th><th className="text-right">Change</th></tr></thead>
            <tbody>{ps.filter((p) => p.fiscalYearId === fy.id).map((p) => {
              const w = waiting(p.id);
              return (
                <tr key={p.id}>
                  <td className="font-medium">{p.name}</td>
                  <td className="text-muted">{fmtDate(p.startDate)} to {fmtDate(p.endDate)}</td>
                  <td><Status value={p.status} /></td>
                  <td><Status value={tp(p.id, "FBR")} /></td>
                  <td><Status value={tp(p.id, "SRB")} /></td>
                  <td className="text-right">
                    {w ? <Link href="/approvals" className="inline-flex items-center gap-1.5 rounded-md bg-warn-soft px-2 py-0.5 text-[12px] text-warn">Waiting for approval: {w.r.kind === "period_close" ? "close" : "reopen"}</Link>
                      : canAsk && p.status === "open" ? <ActionButton action={requestPeriodCloseAction.bind(null, p.id)} prompt={`Ask to close ${p.name}. Reason (e.g. "Month-end close done"):`}>Ask to close</ActionButton>
                      : canAsk && p.status === "closed" ? <ActionButton action={requestPeriodReopenAction.bind(null, p.id)} prompt={`Ask to reopen ${p.name}. Why does it need to reopen? (logged in the audit trail)`}>Ask to reopen</ActionButton>
                      : null}
                  </td>
                </tr>);
            })}</tbody>
          </table>
        </Card>))}
    </>
  );
}
