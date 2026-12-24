import Link from "next/link";
import { getCtx } from "@/lib/session";
import { can } from "@/domain/core/permissions";
import { listEntities, listRuns } from "@/domain/consolidation";
import { reportDates } from "@/components/date-range";
import { createRunAction } from "@/app/module-actions";
import { FormCard, Inp, Tbl } from "@/components/kit";
import { Card, PageHeader, Status, fmtDate } from "@/components/ui";

export default async function Group() {
  const ctx = await getCtx(), [runs, companies, d] = await Promise.all([listRuns(ctx), listEntities(ctx), reportDates(ctx, {})]);
  return (<>
    <PageHeader title="Group accounts" subtitle="Consolidated profit, balance sheet and cash flow of this company and the ones it owns." actions={<Link className="btn" href="/group/companies">Companies ({companies.length})</Link>} />
    <Card><Tbl head={["Number", "Period", "Status", "Approved"]} empty="No group accounts yet. Add the companies first, then start one below." rows={runs.map((r) => [<Link key="l" className="link code" href={`/group/${r.id}`}>{r.number}</Link>, `${fmtDate(r.fromDate)} to ${fmtDate(r.asOf)}`, <Status key="s" value={r.status} />, fmtDate(r.approvedAt)])} /></Card>
    {can(ctx, "group.manage") && <FormCard title="Start group accounts" action={createRunAction} submit="Start" redirectTo="/group/{id}"><Inp name="fromDate" label="From" type="date" value={d.from} required /><Inp name="asOf" label="To" type="date" value={d.to} required /></FormCard>}
  </>);
}
