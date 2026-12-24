import Link from "next/link";
import { getCtx } from "@/lib/session";
import { FREQUENCY, listRecurring, type Frequency } from "@/domain/gl/recurring";
import { can } from "@/domain/core/permissions";
import { deleteRecurringAction, pauseRecurringAction, runRecurringAction } from "@/app/actions";
import { ActionButton } from "@/components/client";
import { Icon } from "@/components/icons";
import { Badge, Card, Notice, PageHeader, fmtDate } from "@/components/ui";
import { formatMoney } from "@/domain/money";
import { today } from "@/lib/lookups";

export default async function Recurring({ searchParams }: { searchParams: Promise<{ saved?: string }> }) {
  const ctx = await getCtx();
  const sp = await searchParams;
  const rows = await listRecurring(ctx);
  const edit = can(ctx, "journal.create");
  const now = today();
  const due = rows.filter(({ r }) => r.isActive && r.nextRunOn <= now).length;
  return (<>
    <PageHeader title="Recurring journals" subtitle="Journals that repeat: rent, standing accruals, monthly allocations. Due ones are created automatically when someone who can enter journals signs in, and each goes for approval."
      actions={edit && <>
        {due > 0 && <ActionButton action={runRecurringAction}>Create {due} due now</ActionButton>}
        <Link href="/gl/recurring/new" className="btn btn-primary"><Icon name="plus" size={15} />New recurring journal</Link></>} />
    {sp.saved && <div className="mb-4"><Notice tone="good">Recurring journal saved. Its first journal is created on the first date you chose.</Notice></div>}
    <Card><table className="table">
      <thead><tr><th>Name</th><th>Repeats</th><th className="num">Amount</th><th>Next journal</th><th>Ends</th><th>Created so far</th><th>Status</th><th></th></tr></thead>
      <tbody>{rows.length === 0 ? <tr><td colSpan={8} className="py-6 text-center text-muted">No recurring journals yet. Create one for anything you enter the same way every month.</td></tr>
        : rows.map(({ r, by }) => {
          const amount = r.lines.reduce((a, l) => a + Number(l.debit), 0);
          return <tr key={r.id}>
            <td><div className="font-medium">{r.name}</div><div className="text-[12px] text-muted">{r.description} · set up by {by}</div>
              {r.lastError && <div className="mt-1 text-[12px] text-bad">Last run failed: {r.lastError}</div>}</td>
            <td>{FREQUENCY[r.frequency as Frequency] ?? r.frequency}</td>
            <td className="num">{formatMoney(amount)}</td>
            <td>{r.isActive ? <>{fmtDate(r.nextRunOn)}{r.nextRunOn <= now && <> <Badge tone="warn">due</Badge></>}</> : "—"}</td>
            <td>{r.endOn ? fmtDate(r.endOn) : <span className="text-muted">no end</span>}</td>
            <td>{r.runs}{r.lastRunOn && <div className="text-[12px] text-muted">last {fmtDate(r.lastRunOn)}</div>}</td>
            <td>{r.isActive ? <Badge tone="good">active</Badge> : <Badge>paused</Badge>}</td>
            <td className="whitespace-nowrap text-right">{edit && <><ActionButton action={pauseRecurringAction.bind(null, r.id, !r.isActive)}>{r.isActive ? "Pause" : "Resume"}</ActionButton>
              {r.runs === 0 && <> <ActionButton variant="danger" action={deleteRecurringAction.bind(null, r.id)} confirm={`Delete the recurring journal "${r.name}"? It has not created any journals yet.`}>Delete</ActionButton></>}</>}</td>
          </tr>;
        })}</tbody></table></Card>
    <p className="mt-3 text-[12.5px] text-muted">Created journals appear in <Link className="link" href="/gl/journals?status=pending_approval">Approve journals</Link> with the month in their description. If a period is closed, that run waits and the reason is shown here.</p>
  </>);
}
