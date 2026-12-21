"use server";
/**
 * Server actions: the only bridge between the UI and the domain services. Each one resolves the
 * acting user, calls a service, turns business-rule errors into a message, and refreshes pages.
 */
import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { getCtx } from "@/lib/session";
import { DomainError } from "@/domain/core/errors";
import type { Ctx } from "@/domain/core/context";
import * as journals from "@/domain/gl/journals";
import * as periods from "@/domain/gl/periods";
import * as inv from "@/domain/ar/invoices";
import * as rec from "@/domain/ar/receipts";
import * as einv from "@/domain/ar/einvoice";
import * as bills from "@/domain/ap/bills";
import * as pay from "@/domain/ap/payments";
import * as taxRepo from "@/domain/tax/repo";
import * as settle from "@/domain/tax/settlement";
import { saveParty, type PartyInput } from "@/domain/parties";

export type ActionResult<T = unknown> = { ok: true; data: T } | { ok: false; error: string };

async function run<T>(fn: (ctx: Ctx) => Promise<T>): Promise<ActionResult<T>> {
  try {
    const ctx = await getCtx();
    const data = await fn(ctx);
    revalidatePath("/", "layout");
    return { ok: true, data };
  } catch (e) {
    if (e instanceof DomainError) return { ok: false, error: e.message };
    console.error(e);
    return { ok: false, error: "Something went wrong. The error has been logged on the server." };
  }
}

export async function switchUser(userId: number) {
  (await cookies()).set("erp_user", String(userId), { path: "/", httpOnly: true, sameSite: "lax" });
  revalidatePath("/", "layout");
}

// ── General ledger ──
export async function createJournalAction(input: journals.JournalInput) { return run((c) => journals.createJournal(c, input).then((j) => j!.id)); }
export async function submitJournalAction(id: number) { return run((c) => journals.submitJournal(c, id)); }
export async function approveJournalAction(id: number) { return run((c) => journals.approveJournal(c, id)); }
export async function rejectJournalAction(id: number, reason: string) { return run((c) => journals.rejectJournal(c, id, reason)); }
export async function postJournalAction(id: number) { return run((c) => journals.postJournal(c, id)); }
export async function discardJournalAction(id: number) { return run((c) => journals.discardJournal(c, id)); }
export async function reverseJournalAction(id: number, date: string, reason: string) { return run((c) => journals.reverseJournal(c, id, date, reason).then((j) => j!.id)); }
export async function closePeriodAction(id: number) { return run((c) => periods.closePeriod(c, id)); }
export async function reopenPeriodAction(id: number, reason: string) { return run((c) => periods.reopenPeriod(c, id, reason)); }
export async function advanceTaxPeriodAction(periodId: number, j: "FBR" | "SRB" | "PRA" | "KPRA" | "BRA" | "ICT", to: "open" | "in_preparation" | "filed" | "locked", cpr?: string) {
  return run((c) => periods.advanceTaxPeriod(c, periodId, j, to, cpr));
}

// ── Receivables ──
export async function previewInvoiceAction(input: inv.InvoiceInput) { return run((c) => inv.previewInvoice(c, input)); }
export async function saveInvoiceAction(input: inv.InvoiceInput, id?: number) {
  return run(async (c) => { if (id) { await inv.updateDraftInvoice(c, id, input); return id; } return (await inv.createInvoice(c, input))!; });
}
export async function postInvoiceAction(id: number) { return run((c) => inv.postInvoice(c, id)); }
export async function cancelInvoiceAction(id: number, reason: string) { return run((c) => inv.cancelInvoice(c, id, reason)); }
export async function submitEInvoiceAction(id: number) { return run((c) => einv.submitEInvoice(c, id)); }
export async function createReceiptAction(input: rec.ReceiptInput) { return run((c) => rec.createReceipt(c, input)); }

// ── Payables ──
export async function previewBillAction(input: bills.BillInput) { return run((c) => bills.previewBill(c, input)); }
export async function saveBillAction(input: bills.BillInput, id?: number) {
  return run(async (c) => { if (id) { await bills.updateDraftBill(c, id, input); return id; } return (await bills.createBill(c, input))!; });
}
export async function postBillAction(id: number) { return run((c) => bills.postBill(c, id)); }
export async function cancelBillAction(id: number, reason: string) { return run((c) => bills.cancelBill(c, id, reason)); }
export async function previewPaymentAction(input: pay.PaymentInput) { return run((c) => pay.previewPayment(c, input)); }
export async function createPaymentAction(input: pay.PaymentInput) { return run((c) => pay.createPayment(c, input)); }
export async function approvePaymentAction(id: number) { return run((c) => pay.approvePayment(c, id)); }
export async function postPaymentAction(id: number) { return run((c) => pay.postPayment(c, id)); }
export async function cancelPaymentAction(id: number, reason: string) { return run((c) => pay.cancelPayment(c, id, reason)); }

// ── Tax ──
export async function newTaxCodeVersionAction(code: string, rate: string, effectiveFrom: string, legalRef: string) {
  return run((c) => taxRepo.newTaxCodeVersion(c, code, { rate, effectiveFrom, legalRef }));
}
export async function postSettlementAction(periodId: number, j: "FBR" | "SRB" | "PRA" | "KPRA" | "BRA" | "ICT") { return run((c) => settle.postSettlement(c, periodId, j)); }
export async function paySalesTaxAction(input: Omit<Parameters<typeof settle.paySalesTax>[1], "cprNo">, cprNo: string) { return run((c) => settle.paySalesTax(c, { ...input, cprNo })); }
export async function depositWithholdingAction(input: Parameters<typeof settle.depositWithholding>[1]) { return run((c) => settle.depositWithholding(c, input)); }

// ── Master data ──
export async function savePartyAction(input: PartyInput, id?: number) { return run((c) => saveParty(c, input, id)); }
