import Link from "next/link";
import { asc, eq } from "drizzle-orm";
import { periods, users } from "@/db/schema";
import { getCtx } from "@/lib/session";
import { today } from "@/lib/lookups";
import { can } from "@/domain/core/permissions";
import { closeStatus } from "@/domain/close";
import { currentPeriod } from "@/domain/dashboard";
import { completeTaskAction, reopenTaskAction, reverseAccrualsAction, saveTaskAction, startCloseAction } from "@/app/enterprise-actions";
import { ActionButton, SubmitForm } from "@/components/client";
import { Badge, Card, Empty, Field, Notice, PageHeader, Stat, Status, fmtDate } from "@/components/ui";

export default async function Close({ searchParams }: { searchParams: Promise<{ period?: string; edit?: string }> }) {
  const sp = await searchParams, ctx = await getCtx(), all = await ctx.db.select().from(periods).where(eq(periods.companyId, ctx.companyId)).orderBy(asc(periods.startDate)), now = today();
  const pid = all.find((p) => p.id === Number(sp.period))?.id ?? (await currentPeriod(ctx, now)).id, c = await closeStatus(ctx, pid), people = await ctx.db.select({ id: users.id, name: users.name }).from(users).where(eq(users.companyId, ctx.companyId));
  const edit = can(ctx, "close.manage"), e = c.tasks.find((t) => t.id === Number(sp.edit)), reversals = c.tasks.find((t) => t.seq === 3)?.check?.ok === false;
  return (<>
    <PageHeader title={`Month-end close, ${c.period.name}`} subtitle="The steps to finish a month, who does each, and what the system can check for itself. A started close must be finished before the month can be closed." actions={<>
      {edit && reversals && <ActionButton action={reverseAccrualsAction.bind(null, c.period.endDate < now ? c.period.endDate : now)} confirm="Post the reversal of every accrual that is due?">Reverse accruals due</ActionButton>}
      {edit && c.tasks.length === 0 && c.period.status === "open" && <ActionButton variant="primary" action={startCloseAction.bind(null, pid)}>Start the close</ActionButton>}</>} />
    <form className="mb-4 flex items-end gap-2"><Field label="Month"><select name="period" className="select" defaultValue={pid}>{all.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field><button className="btn">Show</button></form>
    {c.tasks.length > 0 && <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4"><Stat label="Finished" value={`${c.done} of ${c.tasks.length}`} /><Stat label="Ready to tick off" value={c.tasks.filter((t) => !t.doneAt && !t.blockedBy && t.check?.ok !== false).length} /><Stat label="Late" value={c.tasks.filter((t) => t.late).length} /><Stat label="Ledger" value={<Status value={c.period.status} />} /></div>}
    {c.tasks.length > 0 && c.done === c.tasks.length && c.period.status === "open" && <div className="mb-4"><Notice tone="good">Every task is done. Ask to close the month in <Link className="link" href="/gl/periods">Open and close periods</Link>.</Notice></div>}
    <Card>{c.tasks.length === 0 ? <Empty>The close of {c.period.name} has not started.{edit && c.period.status === "open" && " Start it to get the standard tasks with owners and due dates."}</Empty> : <table className="table"><thead><tr><th>#</th><th>Task</th><th>System check</th><th>Owner</th><th>Due</th><th>Done</th><th /></tr></thead>
      <tbody>{c.tasks.map((t, i) => <tr key={t.id}><td className="text-muted">{i + 1}</td><td>{t.href ? <Link className="link" href={t.href}>{t.title}</Link> : t.title}{t.blockedBy && !t.doneAt && <div className="text-[12px] text-muted">After: {t.blockedBy}</div>}</td>
        <td className="max-w-[320px] text-[12.5px]">{t.check ? <><Badge tone={t.check.ok ? "good" : "warn"}>{t.check.ok ? "ready" : "not ready"}</Badge> <span className="text-muted">{t.check.detail}</span></> : <span className="text-muted">Checked by a person</span>}</td>
        <td>{people.find((p) => p.id === t.ownerId)?.name ?? "—"}</td><td className="whitespace-nowrap">{fmtDate(t.dueDate) || "—"} {t.late && <Badge tone="bad">late</Badge>}</td><td>{t.doneAt ? <>{t.by}<div className="text-[12px] text-muted">{fmtDate(t.doneAt)}</div></> : ""}</td>
        <td className="whitespace-nowrap text-right">{edit && <span className="inline-flex items-start gap-2">{!t.doneAt && <Link className="link self-center text-[12.5px]" href={`?period=${pid}&edit=${t.id}`}>Edit</Link>}{t.doneAt ? <ActionButton action={reopenTaskAction.bind(null, t.id)}>Undo</ActionButton> : <ActionButton action={completeTaskAction.bind(null, t.id)} disabled={!!t.blockedBy || t.check?.ok === false}>Mark done</ActionButton>}</span>}</td></tr>)}</tbody></table>}</Card>
    {edit && c.tasks.length > 0 && c.period.status === "open" && <Card className="mt-4" title={e ? "Edit task" : "Add a task"}><SubmitForm key={e?.id ?? "new"} action={saveTaskAction.bind(null, pid)} submitLabel={e ? "Save task" : "Add task"} resetOnSuccess={!e} className="p-4">{e && <input type="hidden" name="id" value={e.id} />}<div className="grid grid-cols-1 gap-3 md:grid-cols-3">
      <Field label="Task"><input name="title" className="input" required defaultValue={e?.title} /></Field><Field label="Owner"><select name="ownerId" className="select" defaultValue={e?.ownerId ?? ""}><option value="">Nobody yet</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field><Field label="Due"><input type="date" name="dueDate" className="input" defaultValue={e?.dueDate ?? ""} /></Field></div></SubmitForm></Card>}
  </>);
}
