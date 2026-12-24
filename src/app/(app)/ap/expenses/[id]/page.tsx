import Link from "next/link";
import { notFound } from "next/navigation";
import { getCtx } from "@/lib/session";
import { formLookups, today } from "@/lib/lookups";
import { can } from "@/domain/core/permissions";
import { getClaim } from "@/domain/expenses";
import { D } from "@/domain/money";
import { approveClaimAction, payClaimAction, returnClaimAction, submitClaimAction } from "@/app/enterprise-actions";
import { ActionButton, SubmitForm } from "@/components/client";
import { Files } from "@/components/files";
import { RecordHistory } from "@/components/history";
import { Card, Field, Money, Notice, PageHeader, Stat, Status, fmtDate } from "@/components/ui";

export default async function ClaimPage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id) || 0, ctx = await getCtx(), data = await getClaim(ctx, id); if (!data) notFound();
  const { c, by, lines } = data, enter = can(ctx, "expense.enter"), pay = can(ctx, "expense.pay") && c.status === "approved", lk = pay ? await formLookups(ctx) : null;
  return (<>
    <PageHeader title={`Expense claim ${c.number}`} subtitle={<>{c.employee} · {c.purpose} · {fmtDate(c.claimDate)} · entered by {by} · <Status value={c.status} /></>} actions={<>
      {enter && ["draft", "rejected"].includes(c.status) && <Link className="btn" href={`/ap/expenses/${id}/edit`}>Edit</Link>}{enter && c.status === "draft" && <ActionButton variant="primary" action={submitClaimAction.bind(null, id)}>Submit for approval</ActionButton>}
      {c.status === "submitted" && can(ctx, "expense.approve") && c.createdBy !== ctx.userId && <><ActionButton action={returnClaimAction.bind(null, id)} prompt="Why is it being returned?">Return</ActionButton><ActionButton variant="primary" action={approveClaimAction.bind(null, id)}>Approve</ActionButton></>}</>} />
    {c.status === "rejected" && c.decisionNote && <div className="mb-4"><Notice>Returned: {c.decisionNote}. Edit it to correct and submit again.</Notice></div>}
    <div className="mb-4 grid grid-cols-1 gap-3 md:grid-cols-3"><Stat label="Claimed" value={<Money value={c.total} />} /><Stat label="Taken from advance" value={<Money value={c.advanceUsed} />} /><Stat label="Owed to the employee" value={<Money value={c.status === "approved" ? D(c.total).minus(c.advanceUsed).toFixed(2) : 0} />} hint={c.paidOn ? `Settled ${fmtDate(c.paidOn)}` : undefined} /></div>
    <Card title="Expenses" actions={<span className="flex gap-3 text-[12.5px]">{c.journalId && <Link className="link" href={`/gl/journals/${c.journalId}`}>Posting</Link>}{c.paymentJournalId && <Link className="link" href={`/gl/journals/${c.paymentJournalId}`}>Payment</Link>}</span>}><table className="table"><thead><tr><th>Date</th><th>Category</th><th>Description</th><th>Receipt</th><th className="num">Amount</th></tr></thead>
      <tbody>{lines.map(({ l, category }) => <tr key={l.id}><td>{fmtDate(l.expenseDate)}</td><td>{category}</td><td>{l.description}</td><td>{l.receiptNo}</td><td className="num"><Money value={l.amount} /></td></tr>)}</tbody></table></Card>
    {lk && <Card className="mt-4" title="Pay the employee"><SubmitForm action={payClaimAction.bind(null, id)} submitLabel="Record payment" className="p-4"><div className="grid grid-cols-1 gap-3 md:grid-cols-2"><Field label="Payment date"><input type="date" name="date" required className="input" defaultValue={today() < c.claimDate ? c.claimDate : today()} /></Field><Field label="Paid from"><select name="bankAccountId" className="select">{lk.banks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field></div></SubmitForm></Card>}
    <Files ctx={ctx} entity="expense_claim" id={id} /><RecordHistory ctx={ctx} entity="expense_claim" id={id} />
  </>);
}
