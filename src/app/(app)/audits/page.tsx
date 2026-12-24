import Link from "next/link";
import { getCtx } from "@/lib/session";
import { can } from "@/domain/core/permissions";
import { listAudits, openFindings } from "@/domain/audits";
import { createAuditAction, followUpAction } from "@/app/module-actions";
import { ActionButton } from "@/components/client";
import { reportDates } from "@/components/date-range";
import { Area, FormCard, Inp, Sel, Tbl } from "@/components/kit";
import { Badge, Card, PageHeader, Status, fmtDate } from "@/components/ui";

const RISK = { high: "bad", medium: "warn", low: "neutral" } as const;
export default async function Audits() {
  const ctx = await getCtx(), [rows, findings, d] = await Promise.all([listAudits(ctx), openFindings(ctx), reportDates(ctx, {})]), manage = can(ctx, "audit.manage");
  return (<>
    <PageHeader title="Audits" subtitle="Internal and external audits: plan, requests, working papers, findings and follow-up." />
    <Card><Tbl head={["Number", "Audit", "Kind", "Lead auditor", "Period", "Due", "#Findings", "#Open items", "Status"]} empty="No audits yet." rows={rows.map(({ e, findings: n, open }) => [<Link key="l" className="link code" href={`/audits/${e.id}`}>{e.number}</Link>, e.title, e.kind, e.leadAuditor, `${fmtDate(e.fromDate)} to ${fmtDate(e.toDate)}`, fmtDate(e.dueDate), n, open, <Status key="s" value={e.status} />])} /></Card>
    <Card className="mt-4" title="Findings still to be fixed"><Tbl head={["Audit", "Finding", "Risk", "Action promised", "By", ""]} empty="None." rows={findings.map(({ i, number }) => [<Link key="l" className="link code" href={`/audits/${i.engagementId}`}>{number}</Link>, i.title, <Badge key="r" tone={RISK[i.risk as keyof typeof RISK] ?? "neutral"}>{i.risk}</Badge>, i.action ?? "No response yet", fmtDate(i.actionDue), manage && i.status === "responded" ? <ActionButton key="f" action={followUpAction.bind(null, i.id)} confirm="Has the promised action been checked and found done?">Fixed</ActionButton> : ""])} /></Card>
    {manage && <FormCard title="New audit" action={createAuditAction} submit="Create" redirectTo="/audits/{id}"><Inp name="title" label="Title" required className="md:col-span-2" /><Sel name="kind" label="Kind" blank={null} value="internal" options={[{ value: "internal", label: "Internal" }, { value: "external", label: "External" }]} /><Inp name="leadAuditor" label="Lead auditor or firm" required /><Inp name="fromDate" label="Period from" type="date" value={d.from} required /><Inp name="toDate" label="Period to" type="date" value={d.to} required /><Inp name="dueDate" label="Report due" type="date" /><Area name="scope" label="Scope" required rows={2} /></FormCard>}
  </>);
}
