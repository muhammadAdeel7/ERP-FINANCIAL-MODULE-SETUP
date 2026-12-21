import Link from "next/link";
import { notFound } from "next/navigation";
import { and, eq } from "drizzle-orm";
import { apBills, apPaymentAllocations, apPayments, bankAccounts, parties, users, withholdingEntries } from "@/db/schema";
import { getCtx } from "@/lib/session";
import { can } from "@/domain/core/permissions";
import { Card, Money, PageHeader, Status, fmtDate } from "@/components/ui";
import { ActionButton } from "@/components/client";
import { approvePaymentAction, cancelPaymentAction, postPaymentAction } from "@/app/actions";
import { previewPayment } from "@/domain/ap/payments";

export default async function PaymentPage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  const ctx = await getCtx();
  const [p] = await ctx.db.select().from(apPayments).where(and(eq(apPayments.id, id), eq(apPayments.companyId, ctx.companyId)));
  if (!p) notFound();
  const [v] = await ctx.db.select().from(parties).where(eq(parties.id, p.vendorId));
  const [bank] = await ctx.db.select().from(bankAccounts).where(eq(bankAccounts.id, p.bankAccountId));
  const allocs = await ctx.db.select({ a: apPaymentAllocations, b: apBills }).from(apPaymentAllocations).innerJoin(apBills, eq(apBills.id, apPaymentAllocations.billId)).where(eq(apPaymentAllocations.paymentId, id));
  const people = await ctx.db.select().from(users).where(eq(users.companyId, ctx.companyId));
  const who = (u: number | null) => people.find((x) => x.id === u)?.name ?? "—";
  const posted = p.status === "posted";
  const wht = posted
    ? (await ctx.db.select().from(withholdingEntries).where(eq(withholdingEntries.paymentId, id))).map((e) => ({ section: e.section, base: e.baseAmount, rate: e.rate, amount: e.amount, why: `${e.payeeType}, ATL ${e.payeeAtlStatus}` }))
    : (await previewPayment(ctx, { vendorId: p.vendorId, paymentDate: p.paymentDate, bankAccountId: p.bankAccountId, allocations: allocs.map(({ a }) => a) }).catch(() => ({ lines: [] }))).lines.map((l) => ({ section: l.section, base: l.base, rate: l.rate, amount: l.amount, why: l.reasons.join(" · ") }));
  return (
    <>
      <PageHeader title={`Payment ${p.number}`} subtitle={<>{fmtDate(p.paymentDate)} · {v.legalName} · <Status value={p.status} /></>}
        actions={<>
          {p.status === "pending_approval" && can(ctx, "payment.approve") && <ActionButton action={approvePaymentAction.bind(null, id)} variant="primary">Approve</ActionButton>}
          {p.status === "approved" && can(ctx, "payment.approve") && <ActionButton action={postPaymentAction.bind(null, id)} variant="primary">Post payment</ActionButton>}
          {["pending_approval", "approved"].includes(p.status) && <ActionButton action={cancelPaymentAction.bind(null, id)} variant="danger" prompt="Reason for cancelling:">Cancel</ActionButton>}
          {posted && p.journalId && <Link className="btn" href={`/gl/journals/${p.journalId}`}>View posting</Link>}
        </>} />
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-4">
        <Card><div className="px-4 py-3"><div className="label">Payable settled</div><div className="num text-left text-[18px] font-semibold"><Money value={p.grossAmount} /></div></div></Card>
        <Card><div className="px-4 py-3"><div className="label">Tax withheld</div><div className="num text-left text-[18px] font-semibold"><Money value={p.whtAmount} /></div></div></Card>
        <Card><div className="px-4 py-3"><div className="label">Paid from {bank.name}</div><div className="num text-left text-[18px] font-semibold"><Money value={p.netAmount} /></div></div></Card>
        <Card><div className="px-4 py-3 text-[13px]"><div className="label">Prepared · approved · posted</div>{who(p.createdBy)} · {who(p.approvedBy)} · {who(p.postedBy)}</div></Card>
      </div>
      <Card title="Bills settled" className="mb-4"><table className="table"><thead><tr><th>Bill</th><th>Supplier invoice</th><th className="num">Amount</th></tr></thead>
        <tbody>{allocs.map(({ a, b }) => <tr key={a.id}><td><Link className="link code" href={`/ap/bills/${b.id}`}>{b.number}</Link></td><td className="code text-muted">{b.supplierInvoiceNo}</td><td className="num"><Money value={a.amount} /></td></tr>)}</tbody></table></Card>
      <Card title={posted ? "Withholding register entries" : "Withholding (recalculated at posting; must match the approved amount)"}><table className="table"><thead><tr><th>Section</th><th className="num">Base</th><th className="num">Rate</th><th className="num">Withheld</th><th>Basis</th></tr></thead>
        <tbody>{wht.map((w, i) => <tr key={i}><td>{w.section}</td><td className="num"><Money value={w.base} /></td><td className="num">{Number(w.rate)}%</td><td className="num"><Money value={w.amount} /></td><td className="text-[12px] text-muted">{w.why}</td></tr>)}</tbody></table></Card>
    </>
  );
}
