import Link from "next/link";
import { eq } from "drizzle-orm";
import { parties } from "@/db/schema";
import { getCtx } from "@/lib/session";
import { formLookups, today } from "@/lib/lookups";
import { can } from "@/domain/core/permissions";
import { openItems } from "@/domain/reports";
import { pendingPaymentsByBill } from "@/domain/ap/payments";
import { isDate, plusDays } from "@/domain/core/dates";
import { paymentRunAction } from "@/app/enterprise-actions";
import { SubmitForm } from "@/components/client";
import { Badge, Card, EmptyRow, Field, Money, PageHeader, fmtDate } from "@/components/ui";

export default async function PaymentRun({ searchParams }: { searchParams: Promise<{ due?: string }> }) {
  const ctx = await getCtx(), now = today(), want = (await searchParams).due, due = isDate(want) ? want! : plusDays(now, 7), lk = await formLookups(ctx), pending = await pendingPaymentsByBill(ctx);
  const held = new Map((await ctx.db.select().from(parties).where(eq(parties.companyId, ctx.companyId))).filter((p) => p.onHold).map((p) => [p.id, p.holdReason]));
  const rows = (await openItems(ctx, "ap", now)).filter((i) => i.open.gt(0) && i.due <= due).sort((a, b) => a.due.localeCompare(b.due));
  return (<>
    <PageHeader title="Payment run" subtitle="Pay many bills at once. One payment is made for each supplier and sent for approval; nothing leaves the bank account in the ledger until each is approved and posted." />
    <form className="mb-4 flex items-end gap-2"><Field label="Bills due up to"><input type="date" name="due" className="input" defaultValue={due} /></Field><button className="btn">Show</button></form>
    <Card><SubmitForm action={paymentRunAction} submitLabel="Create payments" redirectTo="/ap/payments" className="p-4">
      <div className="mb-4 grid grid-cols-1 gap-3 md:grid-cols-3"><Field label="Pay from"><select name="bankAccountId" className="select">{lk.banks.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select></Field><Field label="Payment date"><input type="date" name="paymentDate" required className="input" defaultValue={now} /></Field></div>
      <table className="table"><thead><tr><th>Pay</th><th>Bill</th><th>Supplier</th><th>Due</th><th className="num">Owed</th><th /></tr></thead><tbody>{rows.length === 0 && <EmptyRow cols={6}>No unpaid bills are due by this date.</EmptyRow>}
        {rows.map((i) => { const p = pending.get(i.id), h = held.has(i.partyId), off = !!p || h; return <tr key={i.id}><td><input type="checkbox" name={`bill_${i.id}`} aria-label={`Pay ${i.number}`} disabled={off || !can(ctx, "payment.create")} defaultChecked={!off} /></td><td><Link className="link code" href={`/ap/bills/${i.id}`}>{i.number}</Link></td><td>{i.party}</td><td>{fmtDate(i.due)} {i.due < now && <Badge tone="warn">overdue</Badge>}</td><td className="num"><Money value={i.open.toFixed(2)} /></td>
          <td className="text-[12.5px] text-muted">{h ? `On hold: ${held.get(i.partyId) ?? ""}` : p ? `Already on ${p.number}` : ""}</td></tr>; })}</tbody></table></SubmitForm></Card>
  </>);
}
