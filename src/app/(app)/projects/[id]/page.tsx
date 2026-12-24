import Link from "next/link";
import { notFound } from "next/navigation";
import { getCtx } from "@/lib/session";
import { formLookups, today } from "@/lib/lookups";
import { can } from "@/domain/core/permissions";
import { DomainError } from "@/domain/core/errors";
import { listCategories } from "@/domain/fa/assets";
import { projectReport } from "@/domain/projects";
import { billMilestoneAction, capitaliseAction, closeProjectAction, projectBudgetAction, saveTaskItemAction } from "@/app/module-actions";
import { ActionButton } from "@/components/client";
import { LinesForm } from "@/components/fields";
import { Files } from "@/components/files";
import { RecordHistory } from "@/components/history";
import { FormCard, Inp, Sel, Stats, Tbl } from "@/components/kit";
import { Card, Money, PageHeader, Stat, Status, fmtDate } from "@/components/ui";
import { ProjectForm } from "../form";

export default async function ProjectPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ task?: string }> }) {
  const ctx = await getCtx(), id = Number((await params).id) || 0, now = today(), edit = can(ctx, "project.manage");
  const x = await projectReport(ctx, id, now).catch((e) => { if (e instanceof DomainError) notFound(); throw e; });
  const [lk, cats] = await Promise.all([formLookups(ctx), listCategories(ctx)]), { p } = x, open = p.status !== "closed", editing = (await searchParams).task, e = x.tasks.find(({ t }) => String(t.id) === editing);
  const wip = x.lines.find((l) => l.code === "1570");
  return (<>
    <PageHeader title={`${p.code} ${p.name}`} subtitle={<><Status value={p.status} /> · {fmtDate(p.startDate)}{p.endDate && ` to ${fmtDate(p.endDate)}`}{p.manager && ` · managed by ${p.manager}`}</>}
      actions={<><Link className="btn" href="/projects">All projects</Link>{can(ctx, "project.approve") && <ActionButton action={closeProjectAction.bind(null, id, open)} confirm={open ? "Close this project? Nothing more can be posted to it until it is reopened." : "Reopen this project?"}>{open ? "Close project" : "Reopen"}</ActionButton>}</>} />
    <Stats><Stat label="Revenue" value={<Money value={x.revenue} />} hint={<>Contract <Money value={p.contractValue} /></>} /><Stat label="Cost" value={<Money value={x.cost} />} hint={<>Expected in total <Money value={x.forecastCost} /></>} /><Stat label="Profit so far" value={<Money value={x.profit} />} hint={<>Expected at the end <Money value={x.forecastProfit} /></>} /><Stat label="Complete" value={x.complete ? `${x.complete}%` : "—"} hint={x.complete ? <>Still to spend <Money value={x.costToGo} /></> : "Set an expected cost or a budget"} />
      <Stat label="Billed" value={<Money value={x.billed} />} /><Stat label="Earned but not billed" value={x.workInProgress ? <Money value={x.workInProgress} /> : "—"} hint={x.earned ? <>Earned <Money value={x.earned} />; negative means billed ahead</> : undefined} /><Stat label="Cash in less cash out" value={<Money value={x.netCash} />} hint={<>In <Money value={x.received} />, out <Money value={x.paid} /></>} /><Stat label="Approved hours" value={x.hours} hint={<>{x.billableHours} billable, worth <Money value={x.timeCost} /></>} /></Stats>
    <Card title="Budget and actual"><Tbl head={["Code", "Account", "#Budget", "#Actual", "#Variance"]} empty="Nothing has been budgeted or posted to this project yet." rows={x.lines.map((l) => [l.code, l.name, <Money key="b" value={l.budget} blankZero />, <Money key="a" value={l.actual} />, <span key="v" className={Number(l.variance) < 0 && Number(l.budget) ? "text-bad" : ""}><Money value={l.variance} /></span>])} /></Card>
    <Card className="mt-4" title="Tasks and billing milestones"><Tbl head={["Task or milestone", "Due", "#Done", "#To bill", "Invoice", ""]} empty="No tasks yet." rows={x.tasks.map(({ t, invoice, invoiceStatus }) => [t.name, fmtDate(t.dueDate), `${Number(t.progress)}%`, <Money key="m" value={t.billAmount} blankZero />, t.invoiceId ? <Link key="i" className="link" href={`/ar/invoices/${t.invoiceId}`}>{invoice} ({invoiceStatus})</Link> : "", <span key="a" className="flex justify-end gap-2">{edit && open && <Link className="link" href={`?task=${t.id}#task`}>Edit</Link>}{Number(t.billAmount) > 0 && (!t.invoiceId || invoiceStatus === "cancelled") && can(ctx, "ar.post") && open && <ActionButton action={billMilestoneAction.bind(null, t.id)} redirectTo="/ar/invoices/{id}">Make invoice</ActionButton>}</span>])} /></Card>
    {edit && open && <>
      <div id="task"><FormCard id={e ? `t${e.t.id}` : `new${x.tasks.length}`} title={e ? "Edit task" : "Add a task or milestone"} action={saveTaskItemAction.bind(null, id)} redirectTo={`/projects/${id}`}>{e && <input type="hidden" name="id" value={e.t.id} />}<Inp name="name" label="Name" required value={e?.t.name} /><Inp name="dueDate" label="Due" type="date" value={e?.t.dueDate} /><Inp name="progress" label="Percent done" type="amount" value={e ? Number(e.t.progress) : ""} /><Inp name="billAmount" label="Amount to bill when done" type="amount" value={e ? Number(e.t.billAmount) || "" : ""} /></FormCard></div>
      <Card className="mt-4" title="Budget"><LinesForm key={x.budgetCost} accounts={lk.accounts.filter((a) => !a.isControl)} columns={[{ key: "accountId", label: "Account", type: "account", width: "320px" }, { key: "amount", label: "Amount", type: "amount" }]} blank={{ accountId: "", amount: "" }} initial={x.budget.length ? x.budget.map(({ b }) => ({ accountId: String(b.accountId), amount: b.amount })) : undefined} action={projectBudgetAction.bind(null, id)} submitLabel="Save budget" redirectTo={`/projects/${id}`}><p className="px-4 py-3 text-[13px] text-muted">Budget income accounts for sales and cost accounts for spending.</p></LinesForm></Card>
      {wip && Number(wip.actual) > 0 && can(ctx, "fa.manage") && <FormCard title="Turn into a fixed asset" action={capitaliseAction.bind(null, id)} submit="Add asset and post" redirectTo="/fa/assets/{id}" note={<>Moves the Rs <Money value={wip.actual} /> of capital work in progress on this project to the asset register.</>}><Inp name="description" label="Asset" value={p.name} required /><Sel name="categoryId" label="Category" required options={cats.filter((c) => c.isActive).map((c) => ({ value: c.id, label: `${c.code} · ${c.name}` }))} /><Inp name="date" label="Ready for use on" type="date" value={now} required /><Inp name="residualValue" label="Residual value" type="amount" value="0" /></FormCard>}
      <ProjectForm lk={lk} p={p} today={now} /></>}
    <Files ctx={ctx} entity="project" id={id} /><RecordHistory ctx={ctx} entity="project" id={id} />
  </>);
}
