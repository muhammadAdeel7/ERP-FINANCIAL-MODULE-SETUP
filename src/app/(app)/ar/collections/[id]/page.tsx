import Link from "next/link";
import { notFound } from "next/navigation";
import { getCtx } from "@/lib/session";
import { today } from "@/lib/lookups";
import { can } from "@/domain/core/permissions";
import { NOTE_KIND, customerCredit } from "@/domain/credit";
import { formatMoney } from "@/domain/money";
import { addNoteAction, holdAction, releaseHoldAction, resolveDisputeAction, writeOffAction } from "@/app/enterprise-actions";
import { ActionButton, SubmitForm } from "@/components/client";
import { Badge, Card, Empty, EmptyRow, Field, Money, Notice, PageHeader, Stat, fmtDate } from "@/components/ui";

const TONE: Record<string, "good" | "bad" | "warn" | "neutral"> = { kept: "good", broken: "bad", open: "warn" };

export default async function CustomerCredit({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id) || 0, now = today(), ctx = await getCtx(), d = await customerCredit(ctx, id, now); if (!d) notFound();
  const { party: p, row: r, items, notes } = d, edit = can(ctx, "credit.manage"), inv = <>{items.map((i) => <option key={i.id} value={i.id}>{i.number}, Rs {formatMoney(i.open)}</option>)}</>;
  return (<>
    <PageHeader title={p.legalName} subtitle={r ? `Risk ${r.grade}, score ${r.score} out of 100` : "Nothing owed"} actions={<>{items.some((i) => i.daysOverdue > 0) && <Link className="btn" href={`/print/reminder/${id}`} target="_blank">Reminder letter</Link>}{edit && (p.onHold ? <ActionButton action={releaseHoldAction.bind(null, id)} confirm="Allow new invoices to this customer again?">Release hold</ActionButton> : <ActionButton variant="danger" action={holdAction.bind(null, id)} prompt="Reason for the hold (new invoices cannot be posted):">Put on credit hold</ActionButton>)}</>} />
    {p.onHold && <div className="mb-4"><Notice tone="bad">On credit hold: {p.holdReason}</Notice></div>}
    <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4"><Stat label="Owed" value={<Money value={r?.total} />} /><Stat label="Overdue" value={<Money value={r?.overdue} />} /><Stat label="Credit limit" value={p.creditLimit ? <Money value={p.creditLimit} /> : "None set"} hint={r?.limitUse != null ? `${Math.round(r.limitUse)}% used` : undefined} /><Stat label="Usually pays" value={r && r.avgDaysLate > 0 ? `${r.avgDaysLate} days late` : "On time"} /></div>
    <Card title="Unpaid invoices"><table className="table"><thead><tr><th>Invoice</th><th>Date</th><th>Due</th><th>Days late</th><th className="num">Owed</th></tr></thead><tbody>{items.length === 0 && <EmptyRow cols={5}>Nothing is owed.</EmptyRow>}{items.map((i) => <tr key={i.id}><td><Link className="link code" href={`/ar/invoices/${i.id}`}>{i.number}</Link></td><td>{fmtDate(i.date)}</td><td>{fmtDate(i.due)}</td><td>{i.daysOverdue || "—"}</td><td className="num"><Money value={i.open} /></td></tr>)}</tbody></table></Card>
    <Card className="mt-4" title="Contact history">{notes.length === 0 ? <Empty>No calls, promises or disputes recorded.</Empty> : <table className="table"><thead><tr><th>Date</th><th>What</th><th>Note</th><th>Invoice</th><th>By</th><th /></tr></thead><tbody>{notes.map(({ n, by, invoice, state }) => <tr key={n.id}><td className="whitespace-nowrap">{fmtDate(n.createdAt)}</td><td>{NOTE_KIND[n.kind as keyof typeof NOTE_KIND]} {["promise", "dispute"].includes(n.kind) && <Badge tone={TONE[state] ?? "neutral"}>{state}</Badge>}</td>
      <td className="whitespace-pre-line">{n.kind === "promise" && <b className="font-medium">Rs <Money value={n.amount} /> by {fmtDate(n.promiseDate)}. </b>}{n.note}</td><td className="code">{invoice}</td><td>{by}</td><td className="text-right">{edit && n.kind === "dispute" && n.status === "open" && <ActionButton action={resolveDisputeAction.bind(null, n.id)} prompt="How was it resolved?">Resolve</ActionButton>}</td></tr>)}</tbody></table>}</Card>
    <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
      {edit && <Card title="Record a contact"><SubmitForm action={addNoteAction.bind(null, id)} submitLabel="Save note" resetOnSuccess className="p-4"><div className="grid grid-cols-2 gap-3"><Field label="What happened"><select name="kind" className="select">{Object.entries(NOTE_KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field><Field label="About invoice (optional)"><select name="invoiceId" className="select"><option value="">All of them</option>{inv}</select></Field>
        <Field label="Promised date (promises only)"><input type="date" name="promiseDate" className="input" /></Field><Field label="Amount promised or disputed (Rs)"><input name="amount" inputMode="decimal" className="input num" /></Field><Field label="Note" className="col-span-2"><textarea name="note" required className="input h-20" /></Field></div></SubmitForm></Card>}
      {can(ctx, "credit.writeoff") && items.length > 0 && <Card title="Write off a bad debt"><SubmitForm action={writeOffAction} submitLabel="Write off" resetOnSuccess className="p-4"><div className="grid grid-cols-2 gap-3"><Field label="Invoice"><select name="invoiceId" className="select">{inv}</select></Field><Field label="Date"><input type="date" name="date" required className="input" defaultValue={now} /></Field><Field label="Amount (Rs)"><input name="amount" required inputMode="decimal" className="input num" /></Field><Field label="Reason"><input name="reason" required className="input" /></Field></div><p className="mt-3 text-[12.5px] text-muted">Charged against the allowance for expected losses. This posts a journal.</p></SubmitForm></Card>}</div>
  </>);
}
