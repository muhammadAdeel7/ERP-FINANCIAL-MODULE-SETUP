/**
 * Vendor payments with withholding (PDF §4.5, §11.2, §16.2).
 *
 * WHT is calculated at payment time from the bill's withholding category, the payee's registration
 * type and their ATL status on the payment date. The withheld amount is credited to the category's
 * payable account and recorded in the withholding register; only the net goes out of the bank.
 * Payments are maker-checker: prepared by one user, approved by another, then posted.
 */
import { and, eq, inArray } from "drizzle-orm";
import { apBills, apPaymentAllocations, apPayments, bankAccounts, documentTaxLines, whtCategories, withholdingEntries } from "@/db/schema";
import type { Tx } from "@/db/client";
import type { Ctx } from "../core/context";
import { assert, translateDbError } from "../core/errors";
import { audit } from "../core/audit";
import { notifyDeclined } from "../notifications";
import { nextNumber } from "../core/sequences";
import { requirePermission } from "../core/permissions";
import { SYS, getCompany, getParty } from "../core/lookup";
import { D, round2, sum } from "../money";
import { computeWithholding, type WhtResult } from "../tax/engine";
import { loadWht } from "../tax/repo";
import { fiscalYearForDate, openPeriodForDate } from "../gl/periods";
import { postSystemJournal, reverseJournalTx, type JournalLineInput } from "../gl/journals";
import { clearSignOffs, signOff } from "../workflow";
import { reverseWithholding } from "../tax/withholding-reversal";

export const ST_WITHHOLDING_CATEGORY = "ST_WH_11S";

export interface PaymentInput {
  vendorId: number;
  paymentDate: string;
  bankAccountId: number;
  instrumentNo?: string | null;
  allocations: { billId: number; amount: string | number }[];
}

export interface PaymentWhtLine extends WhtResult { billId: number; billNumber: string }

/** Work out the withholding for a set of bill allocations (used for preview and posting). */
async function computePayment(tx: Tx, ctx: Ctx, input: PaymentInput) {
  const vendor = await getParty(tx, ctx.companyId, input.vendorId);
  const company = await getCompany(tx, ctx.companyId);
  assert(!vendor.onHold, `${vendor.legalName} is on payment hold: ${vendor.holdReason ?? "no reason given"}.`);
  const allocs = input.allocations.filter((a) => D(a.amount).gt(0));
  assert(allocs.length, "Select at least one bill to pay.");
  const bills = await tx.select().from(apBills).where(and(eq(apBills.companyId, ctx.companyId), inArray(apBills.id, allocs.map((a) => a.billId))));
  const billMap = new Map(bills.map((b) => [b.id, b]));
  const [stCat] = await tx.select().from(whtCategories).where(and(eq(whtCategories.companyId, ctx.companyId), eq(whtCategories.code, ST_WITHHOLDING_CATEGORY)));

  const lines: PaymentWhtLine[] = [];
  const notes: string[] = [];
  for (const a of allocs) {
    const bill = billMap.get(a.billId);
    assert(bill && bill.status === "posted" && bill.docType === "bill" && bill.vendorId === input.vendorId, "Payments must be allocated to this vendor's posted bills.");
    const open = D(bill.total).minus(bill.amountPaid);
    assert(D(a.amount).lte(open), `Payment to ${bill.number} (${D(a.amount).toFixed(2)}) exceeds its balance of ${open.toFixed(2)}.`);
    const share = D(a.amount).dividedBy(D(bill.total)); // proportion of the bill being settled
    const salesTax = round2(D(bill.taxTotal).times(share));

    if (bill.whtCategoryId) {
      const { category, rates } = await loadWht(tx, ctx.companyId, bill.whtCategoryId);
      lines.push({ ...computeWithholding(category, rates, vendor, input.paymentDate, a.amount, salesTax), billId: bill.id, billNumber: bill.number });
    } else {
      notes.push(`${bill.number}: no withholding category on the bill — no income tax withheld.`);
    }

    // Eleventh Schedule: withhold sales tax when buying taxable goods from a non-active supplier.
    if (company.isStWithholdingAgent && stCat && vendor.atlStatus !== "active") {
      const taxes = await tx.select().from(documentTaxLines).where(and(
        eq(documentTaxLines.companyId, ctx.companyId), eq(documentTaxLines.docType, "ap_bill"), eq(documentTaxLines.docId, bill.id),
        eq(documentTaxLines.jurisdiction, "FBR"), eq(documentTaxLines.taxType, "sales_tax")));
      if (taxes.some((t) => D(t.amount).gt(0))) {
        const { category, rates } = await loadWht(tx, ctx.companyId, stCat.id);
        const r = computeWithholding(category, rates, vendor, input.paymentDate, a.amount, salesTax);
        r.reasons.push("Supplier is not an active taxpayer → Eleventh Schedule sales-tax withholding");
        lines.push({ ...r, billId: bill.id, billNumber: bill.number });
      }
    }
  }
  const gross = sum(allocs.map((a) => a.amount));
  const wht = sum(lines.map((l) => l.amount));
  assert(wht.lt(gross), "Withholding cannot exceed the payment.");
  return { vendor, allocs, billMap, lines, notes, gross, wht, net: gross.minus(wht) };
}

export async function previewPayment(ctx: Ctx, input: PaymentInput) {
  return ctx.db.transaction(async (tx) => {
    const r = await computePayment(tx, ctx, input);
    return {
      gross: r.gross.toFixed(2), wht: r.wht.toFixed(2), net: r.net.toFixed(2), notes: r.notes,
      lines: r.lines.map((l) => ({ bill: l.billNumber, category: l.category.code, section: l.category.section, base: l.baseAmount, rate: l.rate, amount: l.amount, reasons: l.reasons })),
    };
  });
}

/** Prepare a payment; it waits for approval by a different user. */
export async function createPayment(ctx: Ctx, input: PaymentInput) {
  requirePermission(ctx, "payment.create");
  try {
    return await ctx.db.transaction(async (tx) => {
      const [bank] = await tx.select().from(bankAccounts).where(and(eq(bankAccounts.id, input.bankAccountId), eq(bankAccounts.companyId, ctx.companyId)));
      assert(bank, "Bank account not found.");
      const r = await computePayment(tx, ctx, input);
      const fy = await fiscalYearForDate(tx, ctx.companyId, input.paymentDate);
      const number = await nextNumber(tx, ctx.companyId, "ap_payment", fy.taxYear);
      const [p] = await tx.insert(apPayments).values({
        companyId: ctx.companyId, number, vendorId: input.vendorId, paymentDate: input.paymentDate, bankAccountId: bank.id,
        grossAmount: r.gross.toFixed(2), whtAmount: r.wht.toFixed(2), netAmount: r.net.toFixed(2), instrumentNo: input.instrumentNo ?? null,
        status: "pending_approval", createdBy: ctx.userId,
      }).returning();
      await tx.insert(apPaymentAllocations).values(r.allocs.map((a) => ({ paymentId: p.id, billId: a.billId, amount: D(a.amount).toFixed(2) })));
      await audit(tx, ctx, { entity: "ap_payment", entityId: p.id, action: "create", newValues: { ...input, number, wht: r.wht.toFixed(2), net: r.net.toFixed(2) } });
      return { id: p.id, number };
    });
  } catch (e) { translateDbError(e); }
}

/** Payment run: one payment per supplier for the chosen bills, each paid in full and sent for approval. */
export async function paymentRun(ctx: Ctx, input: { billIds: number[]; bankAccountId: number; paymentDate: string }) {
  requirePermission(ctx, "payment.create");
  assert(input.billIds.length, "Tick at least one bill to pay.");
  const bills = await ctx.db.select().from(apBills).where(and(eq(apBills.companyId, ctx.companyId), inArray(apBills.id, input.billIds)));
  const byVendor = new Map<number, { billId: number; amount: string }[]>();
  for (const b of bills) byVendor.set(b.vendorId, [...(byVendor.get(b.vendorId) ?? []), { billId: b.id, amount: D(b.total).minus(b.amountPaid).toFixed(2) }]);
  // All or nothing: one supplier on hold stops the run, so nobody assumes a payment was made that was not.
  return ctx.db.transaction(async (tx) => {
    const made: string[] = [];
    for (const [vendorId, allocations] of byVendor) made.push((await createPayment({ ...ctx, db: tx as unknown as Ctx["db"] }, { vendorId, paymentDate: input.paymentDate, bankAccountId: input.bankAccountId, allocations }))!.number);
    return made;
  });
}

/** Amounts on payments still waiting to be posted, per bill, so a bill is not picked twice. */
export async function pendingPaymentsByBill(ctx: Ctx) {
  const rows = await ctx.db.select({ billId: apPaymentAllocations.billId, amount: apPaymentAllocations.amount, number: apPayments.number }).from(apPaymentAllocations).innerJoin(apPayments, eq(apPayments.id, apPaymentAllocations.paymentId))
    .where(and(eq(apPayments.companyId, ctx.companyId), inArray(apPayments.status, ["draft", "pending_approval", "approved"])));
  return new Map(rows.map((r) => [r.billId, r]));
}

export async function approvePayment(ctx: Ctx, id: number) {
  requirePermission(ctx, "payment.approve");
  return ctx.db.transaction(async (tx) => {
    const [p] = await tx.select().from(apPayments).where(and(eq(apPayments.id, id), eq(apPayments.companyId, ctx.companyId)));
    assert(p, "Payment not found.");
    assert(p.status === "pending_approval", `Payment ${p.number} is ${p.status}.`);
    assert(p.createdBy !== ctx.userId, "You prepared this payment, so someone else must approve it (maker-checker).");
    if (!(await signOff(tx, ctx, { document: "payment", id, entity: "ap_payment", amount: p.grossAmount }))) return;
    await tx.update(apPayments).set({ status: "approved", approvedBy: ctx.userId, approvedAt: new Date() }).where(eq(apPayments.id, id));
    await audit(tx, ctx, { entity: "ap_payment", entityId: id, action: "approve" });
  });
}

/** Turn down a payment waiting for approval. It is cancelled, so its bills can go on a new payment. */
export async function rejectPayment(ctx: Ctx, id: number, reason: string) {
  requirePermission(ctx, "payment.approve"); assert(reason?.trim(), "Say why you are rejecting it.");
  return ctx.db.transaction(async (tx) => {
    const [p] = await tx.select().from(apPayments).where(and(eq(apPayments.id, id), eq(apPayments.companyId, ctx.companyId))).for("update");
    assert(p, "Payment not found.");
    assert(p.status === "pending_approval", `Payment ${p.number} is ${p.status}.`);
    assert(p.createdBy !== ctx.userId, "You prepared this payment, so someone else must decide it. You can cancel it on its own page.");
    await tx.update(apPayments).set({ status: "cancelled" }).where(eq(apPayments.id, id)); await clearSignOffs(tx, ctx, "payment", id);
    await audit(tx, ctx, { entity: "ap_payment", entityId: id, action: "reject", newValues: { status: "cancelled" }, reason: reason.trim() });
    await notifyDeclined(tx, ctx, { to: p.createdBy, what: `Payment ${p.number}`, reason, href: `/ap/payments/${id}` });
  });
}

/** Post an approved payment: Dr AP (gross), Cr bank (net), Cr WHT payable; write the withholding register. */
export async function postPayment(ctx: Ctx, id: number) {
  requirePermission(ctx, "payment.approve");
  try {
    return await ctx.db.transaction(async (tx) => {
      const [p] = await tx.select().from(apPayments).where(and(eq(apPayments.id, id), eq(apPayments.companyId, ctx.companyId)));
      assert(p, "Payment not found.");
      assert(p.status === "approved", `Payment ${p.number} must be approved before posting (it is ${p.status}).`);
      const allocs = await tx.select().from(apPaymentAllocations).where(eq(apPaymentAllocations.paymentId, id));
      const r = await computePayment(tx, ctx, { vendorId: p.vendorId, paymentDate: p.paymentDate, bankAccountId: p.bankAccountId, allocations: allocs });
      assert(r.wht.eq(D(p.whtAmount)),
        `Withholding changed since approval (${p.whtAmount} → ${r.wht.toFixed(2)}), e.g. the vendor's ATL status changed. Cancel and prepare the payment again.`);
      const period = await openPeriodForDate(tx, ctx.companyId, p.paymentDate);
      const [bank] = await tx.select().from(bankAccounts).where(eq(bankAccounts.id, p.bankAccountId));
      const party = { partyId: p.vendorId };
      const jl: JournalLineInput[] = [
        { accountCode: SYS.AP_CONTROL, debit: r.gross.toFixed(2), description: `Payment ${p.number}`, ...party },
        { accountId: bank.glAccountId, credit: r.net.toFixed(2), description: `${p.number} ${p.instrumentNo ?? ""}`.trim(), ...party },
        ...r.lines.filter((l) => D(l.amount).gt(0)).map((l) => ({
          accountId: l.category.payableAccountId, credit: l.amount, taxType: l.category.taxType,
          jurisdiction: l.category.taxType === "st_withholding" ? ("FBR" as const) : null,
          description: `WHT ${l.category.section} @ ${D(l.rate).toString()}% on ${l.baseAmount} (${l.billNumber})`, ...party,
        })),
      ];
      const j = await postSystemJournal(tx, ctx, {
        journalDate: p.paymentDate, source: "cash", description: `Payment ${p.number} — ${r.vendor.legalName}`,
        sourceDocType: "ap_payment", sourceDocId: id, sourceDocNo: p.number, lines: jl,
      });
      await tx.update(apPayments).set({ status: "posted", journalId: j.id, postedBy: ctx.userId }).where(eq(apPayments.id, id));
      for (const a of r.allocs) {
        const b = r.billMap.get(a.billId)!;
        await tx.update(apBills).set({ amountPaid: D(b.amountPaid).plus(a.amount).toFixed(2) }).where(eq(apBills.id, b.id));
      }
      if (r.lines.length) {
        await tx.insert(withholdingEntries).values(r.lines.map((l) => ({
          companyId: ctx.companyId, direction: "deducted_by_us" as const, partyId: p.vendorId, paymentId: id, billId: l.billId,
          categoryId: l.category.id, taxType: l.category.taxType, section: l.category.section, entryDate: p.paymentDate, periodId: period.id,
          baseAmount: l.baseAmount, rate: l.rate, amount: l.amount, payeeAtlStatus: l.atlStatusUsed, payeeType: r.vendor.registrationType,
          accountId: l.category.payableAccountId,
        })));
      }
      await audit(tx, ctx, { entity: "ap_payment", entityId: id, action: "post", newValues: { journal: j.number, gross: r.gross.toFixed(2), wht: r.wht.toFixed(2), net: r.net.toFixed(2) } });
      return { journalId: j.id, journalNumber: j.number };
    });
  } catch (e) { translateDbError(e); }
}

export async function cancelPayment(ctx: Ctx, id: number, reason: string) {
  requirePermission(ctx, "payment.create");
  return ctx.db.transaction(async (tx) => {
    const [p] = await tx.select().from(apPayments).where(and(eq(apPayments.id, id), eq(apPayments.companyId, ctx.companyId)));
    assert(p && ["draft", "pending_approval", "approved"].includes(p.status), "Only unposted payments can be cancelled.");
    await tx.update(apPayments).set({ status: "cancelled" }).where(eq(apPayments.id, id));
    await audit(tx, ctx, { entity: "ap_payment", entityId: id, action: "cancel", reason });
  });
}

/** Undo a posted payment, for example a cheque that was returned: the bills are owed again. */
export async function reversePayment(ctx: Ctx, id: number, date: string, reason: string) {
  requirePermission(ctx, "payment.approve"); assert(reason?.trim(), "Give a reason.");
  try {
    return await ctx.db.transaction(async (tx) => {
      const [p] = await tx.select().from(apPayments).where(and(eq(apPayments.id, id), eq(apPayments.companyId, ctx.companyId))).for("update");
      assert(p?.status === "posted" && p.journalId, "Only a posted payment can be reversed.");
      await reverseWithholding(tx, ctx, { paymentId: id }, date);
      const j = await reverseJournalTx(tx, ctx, p.journalId, date, reason);
      for (const a of await tx.select().from(apPaymentAllocations).where(eq(apPaymentAllocations.paymentId, id))) {
        const [b] = await tx.select().from(apBills).where(eq(apBills.id, a.billId)).for("update");
        await tx.update(apBills).set({ amountPaid: D(b.amountPaid).minus(a.amount).toFixed(2) }).where(eq(apBills.id, b.id));
      }
      await tx.update(apPayments).set({ status: "cancelled", reversedOn: date }).where(eq(apPayments.id, id));
      await audit(tx, ctx, { entity: "ap_payment", entityId: id, action: "reverse", newValues: { number: p.number, journal: j.number }, reason });
      return j.id;
    });
  } catch (e) { translateDbError(e); }
}
