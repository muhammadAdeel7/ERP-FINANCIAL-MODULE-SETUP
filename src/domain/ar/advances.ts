/** Money customers paid before being invoiced (2030): apply it to invoices, refund it, or reverse a receipt entered by mistake. */
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { arAdvanceUses, arInvoices, arReceiptAllocations, arReceipts, bankAccounts, parties } from "@/db/schema";
import type { Tx } from "@/db/client";
import type { Ctx } from "../core/context";
import { assert } from "../core/errors";
import { audit } from "../core/audit";
import { requirePermission } from "../core/permissions";
import { SYS } from "../core/lookup";
import { isDate } from "../core/dates";
import { inTx } from "../core/tx";
import { D, round2, sum } from "../money";
import { postSystemJournal, reverseJournalTx } from "../gl/journals";
import { reverseWithholding } from "../tax/withholding-reversal";

type Receipt = typeof arReceipts.$inferSelect;
async function load(tx: Tx, ctx: Ctx, id: number) {
  const [r] = await tx.select().from(arReceipts).where(and(eq(arReceipts.id, id), eq(arReceipts.companyId, ctx.companyId))).for("update"); assert(r, "Receipt not found.", "not_found"); assert(r.status === "posted", "This receipt has been reversed."); return r;
}
async function unused(tx: Tx, r: Receipt) {
  const used = await tx.select().from(arAdvanceUses).where(eq(arAdvanceUses.receiptId, r.id)), settled = await tx.select().from(arReceiptAllocations).where(eq(arReceiptAllocations.receiptId, r.id));
  return D(r.amountReceived).plus(r.whtDeducted).plus(r.stWithheld).minus(sum(settled.map((a) => a.amount))).minus(sum(used.map((u) => u.amount)));
}

/** Receipts with money still on account. */
export async function listAdvances(ctx: Ctx, customerId?: number) {
  const gross = sql<string>`${arReceipts.amountReceived} + ${arReceipts.whtDeducted} + ${arReceipts.stWithheld}`, settled = sql<string>`(select coalesce(sum(a.amount), 0) from ar_receipt_allocations a where a.receipt_id = ${arReceipts.id})`, used = sql<string>`(select coalesce(sum(u.amount), 0) from ar_advance_uses u where u.receipt_id = ${arReceipts.id})`;
  return ctx.db.select({ r: arReceipts, customer: parties.legalName, left: sql<string>`(${gross} - ${settled} - ${used})::text` }).from(arReceipts).innerJoin(parties, eq(parties.id, arReceipts.customerId))
    .where(and(eq(arReceipts.companyId, ctx.companyId), eq(arReceipts.status, "posted"), customerId ? eq(arReceipts.customerId, customerId) : undefined, sql`${gross} - ${settled} - ${used} > 0`)).orderBy(desc(arReceipts.receiptDate));
}

export async function applyAdvance(ctx: Ctx, receiptId: number, i: { invoiceId: number; date: string; amount: string }) {
  requirePermission(ctx, "ar.post"); assert(isDate(i.date), "Enter the date."); const amount = round2(i.amount || 0); assert(amount.gt(0), "Enter the amount to apply.");
  await inTx(ctx, async (tx) => {
    const r = await load(tx, ctx, receiptId), left = await unused(tx, r); assert(amount.lte(left), `Only Rs ${left.toFixed(2)} of this receipt is still on account.`); assert(i.date >= r.receiptDate, "The date is before the money was received.");
    const [inv] = await tx.select().from(arInvoices).where(and(eq(arInvoices.id, i.invoiceId), eq(arInvoices.companyId, ctx.companyId))).for("update"); assert(inv?.status === "posted" && inv.docType !== "credit_note" && inv.customerId === r.customerId, "Choose one of this customer's posted invoices."); assert(i.date >= inv.invoiceDate, "The date is before the invoice.");
    const open = D(inv.total).minus(inv.amountPaid); assert(amount.lte(open), `${inv.number} has only Rs ${open.toFixed(2)} outstanding.`);
    const [u] = await tx.insert(arAdvanceUses).values({ companyId: ctx.companyId, receiptId, kind: "apply", useDate: i.date, amount: amount.toFixed(2), invoiceId: inv.id, createdBy: ctx.userId }).returning(), p = { partyId: r.customerId };
    const j = await postSystemJournal(tx, ctx, { journalDate: i.date, source: "cash", description: `Advance ${r.number} applied to ${inv.number}`, sourceDocType: "ar_receipt", sourceDocId: r.id, sourceDocNo: r.number, lines: [{ accountCode: SYS.ADVANCES_FROM_CUSTOMERS, debit: amount.toFixed(2), ...p }, { accountCode: SYS.AR_CONTROL, credit: amount.toFixed(2), description: `Settles ${inv.number}`, ...p }] });
    await tx.update(arAdvanceUses).set({ journalId: j.id }).where(eq(arAdvanceUses.id, u.id)); await tx.update(arInvoices).set({ amountPaid: D(inv.amountPaid).plus(amount).toFixed(2) }).where(eq(arInvoices.id, inv.id));
    await audit(tx, ctx, { entity: "ar_receipt", entityId: r.id, action: "apply", newValues: { number: r.number, invoice: inv.number, amount: amount.toFixed(2) } });
  });
}

export async function refundAdvance(ctx: Ctx, receiptId: number, i: { date: string; amount: string; bankAccountId: number; reason: string }) {
  requirePermission(ctx, "payment.approve"); assert(isDate(i.date), "Enter the date."); assert(i.reason?.trim(), "Give a reason."); const amount = round2(i.amount || 0); assert(amount.gt(0), "Enter the amount to refund.");
  await inTx(ctx, async (tx) => {
    const r = await load(tx, ctx, receiptId), left = await unused(tx, r); assert(r.createdBy !== ctx.userId, "You entered this receipt, so someone else must refund it."); assert(amount.lte(left), `Only Rs ${left.toFixed(2)} of this receipt is still on account.`); assert(amount.lte(r.amountReceived), "Only the cash received can be refunded, not the tax withheld."); assert(i.date >= r.receiptDate, "The date is before the money was received.");
    const [bank] = await tx.select().from(bankAccounts).where(and(eq(bankAccounts.id, i.bankAccountId), eq(bankAccounts.companyId, ctx.companyId))); assert(bank, "Bank account not found.");
    const [u] = await tx.insert(arAdvanceUses).values({ companyId: ctx.companyId, receiptId, kind: "refund", useDate: i.date, amount: amount.toFixed(2), createdBy: ctx.userId }).returning(), p = { partyId: r.customerId };
    const j = await postSystemJournal(tx, ctx, { journalDate: i.date, source: "cash", description: `Refund of ${r.number}: ${i.reason.trim()}`, sourceDocType: "ar_receipt", sourceDocId: r.id, sourceDocNo: r.number, lines: [{ accountCode: SYS.ADVANCES_FROM_CUSTOMERS, debit: amount.toFixed(2), ...p }, { accountId: bank.glAccountId, credit: amount.toFixed(2), ...p }] });
    await tx.update(arAdvanceUses).set({ journalId: j.id }).where(eq(arAdvanceUses.id, u.id)); await audit(tx, ctx, { entity: "ar_receipt", entityId: r.id, action: "refund", newValues: { number: r.number, amount: amount.toFixed(2) }, reason: i.reason });
  });
}

/** Undo a receipt (wrong customer, bounced cheque): the ledger entry is mirrored and its invoices are open again. */
export async function reverseReceipt(ctx: Ctx, id: number, date: string, reason: string) {
  requirePermission(ctx, "ar.post"); assert(isDate(date), "Enter the date."); assert(reason?.trim(), "Give a reason.");
  await inTx(ctx, async (tx) => {
    const r = await load(tx, ctx, id); assert(!(await tx.select().from(arAdvanceUses).where(eq(arAdvanceUses.receiptId, id))).length, "Part of this receipt has been applied or refunded since, so it cannot be reversed."); assert(date >= r.receiptDate, "The date is before the receipt.");
    await reverseWithholding(tx, ctx, { receiptId: id }, date); const j = await reverseJournalTx(tx, ctx, r.journalId!, date, reason), settled = await tx.select().from(arReceiptAllocations).where(eq(arReceiptAllocations.receiptId, id));
    if (settled.length) for (const inv of await tx.select().from(arInvoices).where(inArray(arInvoices.id, settled.map((s) => s.invoiceId))).for("update")) await tx.update(arInvoices).set({ amountPaid: D(inv.amountPaid).minus(sum(settled.filter((s) => s.invoiceId === inv.id).map((s) => s.amount))).toFixed(2) }).where(eq(arInvoices.id, inv.id));
    await tx.update(arReceipts).set({ status: "cancelled", reversedOn: date }).where(eq(arReceipts.id, id)); await audit(tx, ctx, { entity: "ar_receipt", entityId: id, action: "reverse", newValues: { number: r.number, journal: j.number }, reason });
  });
}
