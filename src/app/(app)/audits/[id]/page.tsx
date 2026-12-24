import Link from "next/link";
import { notFound } from "next/navigation";
import { getCtx } from "@/lib/session";
import { can } from "@/domain/core/permissions";
import { ITEM_KIND, getAudit } from "@/domain/audits";
import { addAuditItemAction, closeAuditAction, finishItemAction, respondAction } from "@/app/module-actions";
import { ActionButton } from "@/components/client";
import { Files } from "@/components/files";
import { RecordHistory } from "@/components/history";
import { Area, FormCard, Inp, Sel } from "@/components/kit";
import { Badge, Card, PageHeader, Status, fmtDate } from "@/components/ui";

const PLURAL = { step: "Plan", request: "Information requests", workpaper: "Working papers", finding: "Findings" } as const, RISK = { high: "bad", medium: "warn", low: "neutral" } as const;
export default async function AuditPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ answer?: string }> }) {
  const ctx = await getCtx(), id = Number((await params).id) || 0, x = await getAudit(ctx, id); if (!x) notFound(); const { e, items } = x, open = e.status !== "closed", manage = open && can(ctx, "audit.manage"), wanted = (await searchParams).answer, a = items.find((i) => String(i.id) === wanted);
  return (<>
    <PageHeader title={`${e.number} ${e.title}`} subtitle={<>{e.kind} audit by {e.leadAuditor} · {fmtDate(e.fromDate)} to {fmtDate(e.toDate)} · <Status value={e.status} /></>} actions={<Link className="btn" href="/audits">All audits</Link>} />
    <Card title="Scope"><p className="whitespace-pre-wrap px-4 py-3 text-[13px]">{e.scope}</p>{e.conclusion && <p className="whitespace-pre-wrap border-t border-line px-4 py-3 text-[13px]"><b>Conclusion, {fmtDate(e.closedOn)}:</b> {e.conclusion}</p>}</Card>
    {(Object.keys(PLURAL) as (keyof typeof PLURAL)[]).map((k) => { const list = items.filter((i) => i.kind === k); return <Card key={k} className="mt-4" title={`${PLURAL[k]} (${list.length})`}>{list.length === 0 ? <p className="px-4 py-3 text-[13px] text-muted">None yet.</p> : <ul className="divide-y divide-faint">{list.map((i) => <li key={i.id} className="flex items-start justify-between gap-4 px-4 py-3 text-[13px]"><div className="space-y-1">
      <p className="font-medium">{i.title} {i.risk && <Badge tone={RISK[i.risk as keyof typeof RISK]}>{i.risk} risk</Badge>} <Status value={i.status} /></p>{i.detail && <p className="whitespace-pre-wrap text-muted">{i.detail}</p>}{i.recommendation && <p>Recommended: {i.recommendation}</p>}{i.response && <p>Response: {i.response}</p>}{i.action && <p>Action: {i.action}, by {fmtDate(i.actionDue)}</p>}<p className="text-[12px] text-muted">{[i.assignedTo && `For ${i.assignedTo}`, i.dueDate && `due ${fmtDate(i.dueDate)}`, i.doneOn && `closed ${fmtDate(i.doneOn)}`].filter(Boolean).join(" · ")}</p></div>
      <span className="flex shrink-0 gap-2">{open && (k === "request" || k === "finding") && i.status !== "done" && can(ctx, "audit.respond") && <Link className="btn" href={`?answer=${i.id}#answer`}>{i.response ? "Change response" : "Respond"}</Link>}{manage && <ActionButton action={finishItemAction.bind(null, i.id, i.status !== "done")}>{i.status === "done" ? "Reopen" : k === "finding" ? "Fixed" : "Done"}</ActionButton>}</span></li>)}</ul>}</Card>; })}
    {a && open && can(ctx, "audit.respond") && <div id="answer"><FormCard id={`r${a.id}`} title={`Respond: ${a.title}`} action={respondAction.bind(null, a.id)} submit="Send response" redirectTo={`/audits/${id}`}><Area name="response" label="Response" required value={a.response} />{a.kind === "finding" && <><Inp name="action" label="What will be done" value={a.action} className="md:col-span-3" /><Inp name="actionDue" label="By" type="date" value={a.actionDue} /></>}</FormCard></div>}
    {manage && <><FormCard id={`n${items.length}`} title="Add to this audit" action={addAuditItemAction.bind(null, id)} submit="Add"><Sel name="kind" label="What" blank={null} value="step" options={Object.entries(ITEM_KIND).map(([value, label]) => ({ value, label }))} /><Inp name="title" label="Title" required className="md:col-span-2" /><Sel name="risk" label="Risk (findings)" options={["high", "medium", "low"].map((r) => ({ value: r, label: r }))} /><Area name="detail" label="Details" rows={2} /><Inp name="recommendation" label="Recommendation (findings)" className="md:col-span-2" /><Inp name="assignedTo" label="For" /><Inp name="dueDate" label="Due" type="date" /></FormCard>
      <FormCard title="Finish the audit" action={closeAuditAction.bind(null, id)} submit="Close audit" note="Findings may stay open for follow-up once management has responded."><Area name="conclusion" label="Conclusion" required /></FormCard></>}
    <Files ctx={ctx} entity="audit_engagement" id={id} /><RecordHistory ctx={ctx} entity="audit_engagement" id={id} />
  </>);
}
