"use server";
/**
 * Server actions: the only bridge between the UI and the domain services. Each one resolves the
 * acting user, calls a service, turns business-rule errors into a message, and refreshes pages.
 */
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import QRCode from "qrcode";
import { getDb } from "@/db/client";
import { destroySession, getCtx, getSessionUser } from "@/lib/session";
import { DomainError } from "@/domain/core/errors";
import { audit } from "@/domain/core/audit";
import type { Ctx } from "@/domain/core/context";
import * as journals from "@/domain/gl/journals";
import * as recurring from "@/domain/gl/recurring";
import * as periods from "@/domain/gl/periods";
import * as inv from "@/domain/ar/invoices";
import * as rec from "@/domain/ar/receipts";
import * as einv from "@/domain/ar/einvoice";
import * as bills from "@/domain/ap/bills";
import * as pay from "@/domain/ap/payments";
import * as taxRepo from "@/domain/tax/repo";
import * as settle from "@/domain/tax/settlement";
import { saveParty, type PartyInput } from "@/domain/parties";
import * as fa from "@/domain/fa/assets";
import * as cm from "@/domain/cm/cash";
import * as setup from "@/domain/setup";
import * as security from "@/domain/security";
import * as approvals from "@/domain/approvals";
import * as backup from "@/domain/backup";
import { run, type ActionResult } from "@/lib/run-action";

export type { ActionResult };

export async function signOut() {
  const user = await getSessionUser();
  if (user) await audit(await getDb(), { companyId: user.companyId, userId: user.id }, { entity: "user", entityId: user.id, action: "sign_out" });
  await destroySession();
  redirect("/login");
}

// ── General ledger ──
export async function createRecurringAction(input: recurring.RecurringInput) { return run((c) => recurring.createRecurring(c, input).then((r) => r.id)); }
export async function runRecurringAction() { return run((c) => recurring.runDueRecurring(c, new Date().toISOString().slice(0, 10))); }
export async function deleteRecurringAction(id: number) { return run((c) => recurring.deleteRecurring(c, id)); }
export async function pauseRecurringAction(id: number, active: boolean) { return run((c) => recurring.setRecurringActive(c, id, active)); }
export async function createJournalAction(input: journals.JournalInput) { return run((c) => journals.createJournal(c, input).then((j) => j!.id)); }
export async function submitJournalAction(id: number) { return run((c) => journals.submitJournal(c, id)); }
export async function approveJournalAction(id: number) { return run((c) => journals.approveJournal(c, id)); }
export async function rejectJournalAction(id: number, reason: string) { return run((c) => journals.rejectJournal(c, id, reason)); }
export async function postJournalAction(id: number) { return run((c) => journals.postJournal(c, id)); }
export async function discardJournalAction(id: number) { return run((c) => journals.discardJournal(c, id)); }
export async function reverseJournalAction(id: number, date: string, reason: string) { return run((c) => journals.reverseJournal(c, id, date, reason).then((j) => j!.id)); }
export async function requestPeriodCloseAction(id: number, reason: string) { return run((c) => approvals.requestApproval(c, { kind: "period_close", periodId: id, reason })); }
export async function requestPeriodReopenAction(id: number, reason: string) { return run((c) => approvals.requestApproval(c, { kind: "period_reopen", periodId: id, reason })); }
export async function requestTaxUnlockAction(periodId: number, j: "FBR" | "SRB" | "PRA" | "KPRA" | "BRA" | "ICT", reason: string) {
  return run((c) => approvals.requestApproval(c, { kind: "tax_unlock", periodId, jurisdiction: j, reason }));
}
export async function approveRequestAction(id: number) { return run((c) => approvals.decideApproval(c, id, true)); }
export async function rejectRequestAction(id: number, note: string) { return run((c) => approvals.decideApproval(c, id, false, note)); }
export async function withdrawRequestAction(id: number) { return run((c) => approvals.withdrawApproval(c, id)); }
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

// ───────────────────────────── Fixed Assets ─────────────────────────────

type Values = Record<string, string>;
const num = (v: string | undefined) => (v ? Number(v) : null);
const str = (v: string | undefined) => (v?.trim() ? v.trim() : null);

const assetFields = (v: Values) => ({
  description: v.description ?? "", categoryId: Number(v.categoryId), inServiceDate: v.inServiceDate, residualValue: v.residualValue || "0",
  tagNo: str(v.tagNo), serialNo: str(v.serialNo), locationId: num(v.locationId), departmentId: num(v.departmentId), custodian: str(v.custodian),
  lifeMonths: num(v.lifeMonths), rbRate: str(v.rbRate), unitsTotal: str(v.unitsTotal),
});
export async function addAssetAction(v: Values) {
  if (v.source === "invoice") {
    return run((c) => fa.addAssetWithInvoice(c, {
      ...assetFields(v), vendorId: Number(v.vendorId), invoiceNo: v.invoiceNo ?? "", invoiceDate: v.invoiceDate, fbrInvoiceNo: str(v.fbrInvoiceNo),
      amount: v.amount, manualTax: v.taxMode === "manual" ? v.manualTax : null, manualTaxReason: str(v.manualTaxReason),
    }));
  }
  return run((c) => fa.addAsset(c, { ...assetFields(v), cost: v.cost, vendorId: num(v.vendorId), offsetAccountId: Number(v.offsetAccountId), invoiceNo: str(v.reference), invoiceDate: null }));
}
export async function addFromPayablesAction(lineId: number, v: Values) { return run((c) => fa.addFromPayables(c, lineId, assetFields(v))); }
export async function runDepreciationAction(periodId: number) { return run((c) => fa.runDepreciation(c, periodId)); }
export async function retireAssetAction(assetId: number, v: Values) {
  return run((c) => fa.retireAsset(c, assetId, { date: v.date, proceeds: v.proceeds || "0", bankAccountId: num(v.bankAccountId), reason: v.reason ?? "" }));
}
export async function saveCategoryAction(v: Values) {
  return run((c) => fa.saveCategory(c, {
    id: num(v.id) ?? undefined, code: v.code ?? "", name: v.name ?? "", assetAccountId: Number(v.assetAccountId), accumAccountId: num(v.accumAccountId),
    expenseAccountId: num(v.expenseAccountId), method: v.method as fa.CategoryInput["method"], lifeMonths: num(v.lifeMonths), rbRate: str(v.rbRate),
    taxRate: str(v.taxRate), isActive: v.isActive === "on",
  }));
}

// ───────────────────────────── Cash Management ─────────────────────────────
/** Saving a statement reconciles it automatically straight away; whatever is left is shown for a person. */
export async function createStatementAction(input: cm.StatementInput) {
  return run(async (c) => { const id = await cm.createStatement(c, input); if (id) await cm.autoReconcile(c, id).catch(() => undefined); return id; });
}
export async function autoReconcileAllAction() { return run((c) => cm.autoReconcileAll(c)); }
export async function autoReconcileAction(statementId: number) { return run((c) => cm.autoReconcile(c, statementId)); }
export async function matchLineAction(lineId: number, journalLineId: number) { return run((c) => cm.matchLine(c, lineId, journalLineId)); }
export async function unmatchLineAction(lineId: number) { return run((c) => cm.unmatchLine(c, lineId)); }
export async function createEntryAction(lineId: number, v: Values) {
  return run((c) => cm.createEntryFromLine(c, lineId, { accountId: Number(v.accountId), departmentId: num(v.departmentId), description: v.description }));
}
export async function createTransferAction(v: Values) {
  return run((c) => cm.createTransfer(c, { fromBankId: Number(v.fromBankId), toBankId: Number(v.toBankId), date: v.date, amount: v.amount, reference: str(v.reference) }));
}
export async function saveBankAction(v: Values) {
  return run((c) => cm.saveBank(c, { id: num(v.id) ?? undefined, name: v.name ?? "", bankName: str(v.bankName), iban: str(v.iban), glAccountId: Number(v.glAccountId), currency: str(v.currency), isActive: v.isActive === "on" }));
}

// ───────────────────────────── Setup and security ─────────────────────────────
export async function saveDepartmentAction(v: Values) {
  return run((c) => setup.saveDepartment(c, { id: num(v.id) ?? undefined, code: v.code ?? "", name: v.name ?? "", isActive: v.isActive === "on" }));
}
export async function saveLocationAction(v: Values) {
  return run((c) => setup.saveLocation(c, { id: num(v.id) ?? undefined, code: v.code ?? "", name: v.name ?? "", province: v.province as setup.LocationInput["province"], isActive: v.isActive === "on" }));
}
export async function saveUserAction(v: Values) {
  return run((c) => setup.saveUser(c, {
    id: num(v.id) ?? undefined, name: v.name ?? "", email: v.email ?? "", role: v.role as setup.UserInput["role"], isActive: v.isActive === "on",
    responsibilities: Object.keys(v).filter((k) => k.startsWith("resp_")).map((k) => k.slice(5)), newPassword: v.newPassword || undefined,
    mfaRequired: v.mfaRequired === "on",
  }));
}

// ── Security: two-factor sign-in ──
export async function startMfaAction() {
  return run(async (c) => {
    const { secret, uri } = await security.startTotpEnrollment(c);
    return { secret, qr: await QRCode.toString(uri, { type: "svg", margin: 1, errorCorrectionLevel: "M", color: { dark: "#1c2a3a", light: "#ffffff" } }) };
  }, { setup: true, refresh: false });
}
// Recovery codes are shown once by the page itself, so these do not refresh it (the client refreshes after "saved").
export async function confirmMfaAction(code: string) { return run((c) => security.confirmTotpEnrollment(c, code), { refresh: false, setup: true }); }
export async function regenerateRecoveryAction(code: string) { return run((c) => security.regenerateRecoveryCodes(c, code), { refresh: false }); }
export async function disableMfaAction(password: string, code: string) { return run((c) => security.disableTotp(c, password, code)); }
export async function resetUserMfaAction(userId: number) { return run((c) => security.adminResetMfa(c, userId)); }
export async function unlockUserAction(userId: number) { return run((c) => security.adminUnlockUser(c, userId)); }
export async function changePasswordAction(v: Values) {
  // No server re-render here: the form refreshes or reloads the page itself (a re-render during
  // account setup would hit the setup gate).
  return run((c) => setup.changeOwnPassword(c, v.current ?? "", v.next ?? "", v.confirm ?? ""), { setup: true, refresh: false });
}

// ───────────────────────────── Backups ─────────────────────────────
const actorName = async () => (await getSessionUser())?.name ?? "Unknown";
export async function createBackupAction(note: string) { const who = await actorName(); return run((c) => backup.createBackup(c, note, who)); }
export async function deleteBackupAction(name: string) { return run((c) => backup.deleteBackup(c, name)); }
/** Replaces the whole database. Everyone, including the person restoring, is signed out afterwards. */
export async function restoreBackupAction(name: string, confirm: string) { const who = await actorName(); return run((c) => backup.restoreBackup(c, name, confirm, who)); }
