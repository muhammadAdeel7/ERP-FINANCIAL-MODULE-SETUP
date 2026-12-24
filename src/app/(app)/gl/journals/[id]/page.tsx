import { Files } from "@/components/files";
import { RecordHistory } from "@/components/history";
import Link from "next/link";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { users } from "@/db/schema";
import { getCtx } from "@/lib/session";
import { getJournal } from "@/domain/gl/journals";
import { can } from "@/domain/core/permissions";
import { Card, Money, Notice, PageHeader, Status, fmtDate } from "@/components/ui";
import { ActionButton } from "@/components/client";
import { approveJournalAction, discardJournalAction, postJournalAction, rejectJournalAction, reverseJournalAction, submitJournalAction } from "@/app/actions";
import { today } from "@/lib/lookups";
import { copyJournalAction } from "@/app/enterprise-actions";

const DOC_LINKS: Record<string, string> = { ar_invoice: "/ar/invoices/", ap_bill: "/ap/bills/", ap_payment: "/ap/payments/", ar_receipt: "/ar/receipts/", expense_claim: "/ap/expenses/", schedule: "/gl/schedules/", stock_doc: "/inv/entries/", payroll_run: "/pay/runs/" };

export default async function JournalPage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  const ctx = await getCtx();
  const data = await getJournal(ctx, id).catch(() => null);
  if (!data) notFound();
  const { journal: j, lines, totals } = data;
  const people = await ctx.db.select().from(users).where(eq(users.companyId, ctx.companyId));
  const who = (uid: number | null) => people.find((p) => p.id === uid)?.name ?? "—";
  const manual = j.source === "manual" || j.source === "opening";
  // Nobody decides their own work, so the preparer sees that it is waiting instead of buttons that would refuse.
  const waiting = j.status === "pending_approval", decide = waiting && can(ctx, "journal.approve") && j.createdBy !== ctx.userId;
  return (
    <>
      <PageHeader title={`Journal ${j.number}`} subtitle={<>{fmtDate(j.journalDate)} · {j.source.toUpperCase()} · <Status value={j.status} /></>}
        actions={<>
          <Link className="btn" href={`/print/journal/${j.id}`} target="_blank">Print / PDF</Link>
          {manual && can(ctx, "journal.create") && <ActionButton action={copyJournalAction.bind(null, id)} prompt="Date of the new journal (year-month-day):" promptDefault={today()} redirectTo="/gl/journals/{id}">Copy</ActionButton>}
          {j.status === "draft" && manual && can(ctx, "journal.create") && <ActionButton action={submitJournalAction.bind(null, id)} variant="primary">Submit for approval</ActionButton>}
          {j.status === "draft" && manual && can(ctx, "journal.create") && <ActionButton action={discardJournalAction.bind(null, id)} variant="danger" confirm="Discard this draft journal?" redirectTo="/gl/journals">Discard</ActionButton>}
          {decide && <ActionButton action={approveJournalAction.bind(null, id)} variant="primary">Approve</ActionButton>}
          {decide && <ActionButton action={rejectJournalAction.bind(null, id)} prompt="Reason for sending back:">Send back</ActionButton>}
          {j.status === "approved" && can(ctx, "journal.post") && <ActionButton action={postJournalAction.bind(null, id)} variant="primary">Post to ledger</ActionButton>}
          {j.status === "posted" && manual && can(ctx, "journal.reverse") && <ActionButton action={reverseJournalAction.bind(null, id, today() < j.journalDate ? j.journalDate : today())} prompt="Reason for reversal (a reversing journal is posted today):" redirectTo="/gl/journals/{id}">Reverse</ActionButton>}
        </>} />
      {waiting && !decide && <div className="mb-4"><Notice tone="info">Sent for approval. An approver must approve this journal before it can be posted.</Notice></div>}
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Card><div className="px-4 py-3 text-[13px]"><div className="label">Description</div>{j.description}</div></Card>
        <Card><div className="px-4 py-3 text-[13px]"><div className="label">Source document</div>
          {j.sourceDocType && j.sourceDocId && DOC_LINKS[j.sourceDocType] ? <Link className="link" href={`${DOC_LINKS[j.sourceDocType]}${j.sourceDocId}`}>{j.sourceDocNo}</Link> : j.sourceDocNo ?? "Manual entry"}</div></Card>
        <Card><div className="px-4 py-3 text-[13px]"><div className="label">Prepared · approved · posted</div>{who(j.createdBy)} · {who(j.approvedBy)} · {who(j.postedBy)}</div></Card>
        <Card><div className="px-4 py-3 text-[13px]"><div className="label">Reversal</div>
          {j.reversedById ? <Link className="link" href={`/gl/journals/${j.reversedById}`}>Reversed by journal #{j.reversedById}</Link> : j.reversalOfId ? <Link className="link" href={`/gl/journals/${j.reversalOfId}`}>Reverses journal #{j.reversalOfId}</Link> : "—"}</div></Card>
      </div>
      <Card>
        <table className="table">
          <thead><tr><th>#</th><th>Account</th><th>Description</th><th>Tax</th><th className="num">Debit</th><th className="num">Credit</th></tr></thead>
          <tbody>{lines.map(({ line, account }) => (
            <tr key={line.id}>
              <td className="text-muted">{line.lineNo}</td>
              <td><Link className="link" href={`/gl/accounts/${account.id}`}><span className="code">{account.code}</span> {account.name}</Link></td>
              <td className="text-muted">{line.description}</td>
              <td className="text-[12px] text-muted">{[line.jurisdiction, line.taxType?.replace(/_/g, " ")].filter(Boolean).join(" · ")}</td>
              <td className="num"><Money value={line.debit} blankZero /></td>
              <td className="num"><Money value={line.credit} blankZero /></td>
            </tr>))}
          </tbody>
          <tfoot><tr><td colSpan={4}>Total</td><td className="num"><Money value={totals.debit} /></td><td className="num"><Money value={totals.credit} /></td></tr></tfoot>
        </table>
      </Card>
      <Files ctx={ctx} entity="journal" id={j.id} />
      <RecordHistory ctx={ctx} entity="journal" id={j.id} />
    </>
  );
}
