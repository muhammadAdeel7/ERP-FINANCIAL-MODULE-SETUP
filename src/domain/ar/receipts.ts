/**
 * Customer receipts (PDF §16.1): cash received + tax the customer withheld = invoice amount settled.
 * Income tax withheld becomes an advance tax receivable (1240) matched later to the customer's certificate.
 */
import { and, eq, inArray } from "drizzle-orm";
import { arInvoices, arReceiptAllocations, arReceipts, bankAccounts, withholdingEntries } from "@/db/schema";
import type { Ctx } from "../core/context";
import { assert, translateDbError } from "../core/errors";
import { audit } from "../core/audit";
import { nextNumber } from "../core/sequences";
import { requirePermission } from "../core/permissions";
import { SYS, accountByCode, getParty } from "../core/lookup";
import { D, round2, sum } from "../money";
import { fiscalYearForDate, openPeriodForDate } from "../gl/periods";
import { postSystemJournal, type JournalLineInput } from "../gl/journals";

export interface ReceiptInput {
  customerId: number;
  receiptDate: string;
  bankAccountId: number;
  amountReceived: string | number;
  whtDeducted?: string | number;
  stWithheld?: string | number;
  certificateNo?: string | null;
  instrumentNo?: string | null;
  allocations: { invoiceId: number; amount: string | number }[];
}

export async function createReceipt(ctx: Ctx, input: ReceiptInput) {
  requirePermission(ctx, "ar.post");
  try {
    return await ctx.db.transaction(async (tx) => {
      const customer = await getParty(tx, ctx.companyId, input.customerId);
      const [bank] = await tx.select().from(bankAccounts).where(and(eq(bankAccounts.id, input.bankAccountId), eq(bankAccounts.companyId, ctx.companyId)));
      assert(bank, "Bank account not found.");
      const cash = round2(input.amountReceived), wht = round2(input.whtDeducted ?? 0), stw = round2(input.stWithheld ?? 0);
      assert(cash.gte(0) && wht.gte(0) && stw.gte(0), "Amounts cannot be negative.");
      const gross = cash.plus(wht).plus(stw);
      assert(gross.gt(0), "Enter the amount received.");
      const allocs = input.allocations.filter((a) => D(a.amount).gt(0));
      const allocated = sum(allocs.map((a) => a.amount));
      assert(allocated.lte(gross), `Allocations (${allocated.toFixed(2)}) exceed cash + tax withheld (${gross.toFixed(2)}).`);

      const invs = allocs.length ? await tx.select().from(arInvoices).where(and(eq(arInvoices.companyId, ctx.companyId), inArray(arInvoices.id, allocs.map((a) => a.invoiceId)))) : [];
      const invMap = new Map(invs.map((i) => [i.id, i]));
      for (const a of allocs) {
        const inv = invMap.get(a.invoiceId);
        assert(inv && inv.status === "posted" && inv.docType !== "credit_note" && inv.customerId === input.customerId, "Allocations must be to this customer's posted invoices.");
        const open = D(inv.total).minus(inv.amountPaid);
        assert(D(a.amount).lte(open), `Allocation to ${inv.number} (${D(a.amount).toFixed(2)}) exceeds its balance of ${open.toFixed(2)}.`);
      }

      const period = await openPeriodForDate(tx, ctx.companyId, input.receiptDate);
      const fy = await fiscalYearForDate(tx, ctx.companyId, input.receiptDate);
      const number = await nextNumber(tx, ctx.companyId, "ar_receipt", fy.taxYear);
      const [rec] = await tx.insert(arReceipts).values({
        companyId: ctx.companyId, number, customerId: input.customerId, receiptDate: input.receiptDate, bankAccountId: bank.id,
        amountReceived: cash.toFixed(2), whtDeducted: wht.toFixed(2), stWithheld: stw.toFixed(2),
        certificateNo: input.certificateNo ?? null, instrumentNo: input.instrumentNo ?? null, status: "posted", createdBy: ctx.userId,
      }).returning();
      if (allocs.length) await tx.insert(arReceiptAllocations).values(allocs.map((a) => ({ receiptId: rec.id, invoiceId: a.invoiceId, amount: D(a.amount).toFixed(2) })));

      const unallocated = gross.minus(allocated);
      const p = { partyId: customer.id };
      const lines: JournalLineInput[] = [
        { accountId: bank.glAccountId, debit: cash.toFixed(2), description: `Receipt ${number} ${input.instrumentNo ?? ""}`.trim(), ...p },
        { accountCode: SYS.ADVANCE_TAX_FROM_CUSTOMERS, debit: wht.toFixed(2), taxType: "advance_tax", description: `Income tax withheld by ${customer.legalName}`, ...p },
        // Sales tax withheld by the buyer (Eleventh Schedule) reduces our output tax payable to FBR.
        { accountCode: SYS.ST_OUTPUT_GOODS, debit: stw.toFixed(2), taxType: "st_withholding", jurisdiction: "FBR", description: `Sales tax withheld by ${customer.legalName}`, ...p },
        { accountCode: SYS.AR_CONTROL, credit: allocated.toFixed(2), description: `Settles ${allocs.length} invoice(s)`, ...p },
        { accountCode: SYS.ADVANCES_FROM_CUSTOMERS, credit: unallocated.toFixed(2), description: "Unallocated / advance", ...p },
      ];
      const j = await postSystemJournal(tx, ctx, {
        journalDate: input.receiptDate, source: "cash", description: `Receipt ${number} — ${customer.legalName}`,
        sourceDocType: "ar_receipt", sourceDocId: rec.id, sourceDocNo: number, lines,
      });
      await tx.update(arReceipts).set({ journalId: j.id }).where(eq(arReceipts.id, rec.id));
      for (const a of allocs) {
        const inv = invMap.get(a.invoiceId)!;
        await tx.update(arInvoices).set({ amountPaid: D(inv.amountPaid).plus(a.amount).toFixed(2) }).where(eq(arInvoices.id, inv.id));
      }
      const ac = await accountByCode(tx, ctx.companyId, SYS.ADVANCE_TAX_FROM_CUSTOMERS);
      const ao = await accountByCode(tx, ctx.companyId, SYS.ST_OUTPUT_GOODS);
      const whtRows = [
        wht.gt(0) && { taxType: "income_tax_wht" as const, amount: wht, accountId: ac.id },
        stw.gt(0) && { taxType: "st_withholding" as const, amount: stw, accountId: ao.id },
      ].filter(Boolean) as { taxType: "income_tax_wht" | "st_withholding"; amount: typeof wht; accountId: number }[];
      if (whtRows.length) {
        await tx.insert(withholdingEntries).values(whtRows.map((w) => ({
          companyId: ctx.companyId, direction: "deducted_from_us" as const, partyId: customer.id, receiptId: rec.id, taxType: w.taxType,
          entryDate: input.receiptDate, periodId: period.id, baseAmount: allocated.toFixed(2), amount: w.amount.toFixed(2),
          certificateNo: input.certificateNo ?? null, accountId: w.accountId,
        })));
      }
      await audit(tx, ctx, { entity: "ar_receipt", entityId: rec.id, action: "post", newValues: { ...input, number, journal: j.number } });
      return { id: rec.id, number, journalId: j.id };
    });
  } catch (e) { translateDbError(e); }
}
