"use server";
/** Server actions for schedules, budgets, purchase orders, expenses, credit control, close, currencies and files. */
import { run } from "@/lib/run-action";
import { DomainError } from "@/domain/core/errors";
import { canOpen } from "@/lib/responsibilities";
import * as sch from "@/domain/schedules";
import * as bud from "@/domain/budgets";
import * as po from "@/domain/ap/purchase-orders";
import * as bills from "@/domain/ap/bills";
import { paymentRun } from "@/domain/ap/payments";
import * as exp from "@/domain/expenses";
import * as credit from "@/domain/credit";
import * as close from "@/domain/close";
import * as fx from "@/domain/fx";
import * as files from "@/domain/attachments";
import { saveItem } from "@/domain/inv/items";
import * as stk from "@/domain/inv/docs";
import { copyJournal, importJournals } from "@/domain/gl/import";
import { processAutoReversals } from "@/domain/gl/journals";

type V = Record<string, string>;
const num = (v?: string) => (v ? Number(v) : null);
const str = (v?: string) => (v?.trim() ? v.trim() : null);
const amt = (v?: string) => (v ?? "").replace(/,/g, "").trim();

// ── Schedules ──
const schedule = (v: V): sch.ScheduleInput => ({
  kind: v.kind as sch.ScheduleKind, name: v.name ?? "", partyId: num(v.partyId), reference: str(v.reference), startDate: v.startDate, months: Number(v.months), amount: amt(v.amount), annualRate: amt(v.annualRate) || null,
  departmentId: num(v.departmentId), locationId: num(v.locationId), targetAccountId: num(v.targetAccountId), sourceAccountId: num(v.sourceAccountId), bankAccountId: num(v.bankAccountId), skipOpening: v.skipOpening === "on",
  method: (v.method || undefined) as sch.ScheduleInput["method"], shortTerm: v.shortTerm === "on", timing: (v.timing || undefined) as sch.ScheduleInput["timing"], escalation: amt(v.escalation) || null, directCosts: amt(v.directCosts) || null, whtRate: amt(v.whtRate) || null,
});
export async function previewScheduleAction(v: V) { return run((c) => sch.previewSchedule(c, schedule(v)), { refresh: false }); }
export async function createScheduleAction(v: V) { return run((c) => sch.createSchedule(c, schedule(v)).then((r) => r!.id)); }
export async function postDueAction(asOf: string, id?: number) { return run(async (c) => { const r = await sch.postDue(c, asOf, id); if (r.problems.length) throw new DomainError(`${r.posted} posted. ${r.problems.join(" ")}`); return r.posted; }); }
export async function terminateScheduleAction(id: number, v: V) { return run((c) => sch.terminateSchedule(c, id, { date: v.date, amount: amt(v.amount) || null, bankAccountId: num(v.bankAccountId), reason: v.reason ?? "" })); }
export async function reclassAction(v: V) { return run((c) => sch.reclassCurrentPortion(c, v.date)); }

// ── Budgets ──
export async function createBudgetAction(v: V) { return run((c) => bud.createBudget(c, { fiscalYearId: Number(v.fiscalYearId), name: v.name ?? "", scenario: v.scenario, control: v.control as bud.Control, copyFrom: str(v.copyFrom), increasePct: amt(v.increasePct) || null })); }
export async function setBudgetRowAction(id: number, v: V) {
  return run((c) => bud.setBudgetRow(c, id, { accountId: Number(v.accountId), departmentId: num(v.departmentId), ...(amt(v.annual) ? { annual: amt(v.annual) } : { months: Array.from({ length: 12 }, (_, i) => amt(v[`m${i}`]) || null) }) }));
}
export async function importBudgetAction(id: number, text: string) { return run((c) => bud.importBudget(c, id, text)); }
export async function submitBudgetAction(id: number) { return run((c) => bud.submitBudget(c, id)); }
export async function approveBudgetAction(id: number) { return run((c) => bud.decideBudget(c, id, true)); }
export async function returnBudgetAction(id: number, note: string) { return run((c) => bud.decideBudget(c, id, false, note)); }
export async function freezeBudgetAction(id: number, on: boolean) { return run((c) => bud.setBudgetFrozen(c, id, on)); }
export async function budgetControlAction(id: number, v: V) { return run((c) => bud.setBudgetControl(c, id, v.control as bud.Control)); }
export async function deleteBudgetAction(id: number) { return run((c) => bud.deleteBudget(c, id)); }
export async function transferBudgetAction(id: number, v: V) {
  const [fa, fd] = (v.from ?? "").split(":");
  return run((c) => bud.transferBudget(c, id, { periodId: Number(v.periodId), fromAccountId: Number(fa), fromDepartmentId: num(fd), toAccountId: Number(v.toAccountId), toDepartmentId: num(v.toDepartmentId), amount: amt(v.amount), reason: v.reason ?? "" }));
}

// ── Purchase orders ──
export async function saveOrderAction(id: number | null, h: V, lines: V[]) {
  return run((c) => po.savePurchaseOrder(c, { vendorId: Number(h.vendorId), orderDate: h.orderDate, expectedDate: str(h.expectedDate), locationId: num(h.locationId), departmentId: num(h.departmentId), notes: str(h.notes),
    lines: lines.map((l) => ({ itemId: num(l.itemId), description: l.description, kind: (l.kind || undefined) as "goods" | undefined, quantity: amt(l.quantity), unitPrice: amt(l.unitPrice), accountId: num(l.accountId) })) }, id ?? undefined));
}
export async function submitOrderAction(id: number) { return run((c) => po.submitPurchaseOrder(c, id)); }
export async function approveOrderAction(id: number) { return run((c) => po.decidePurchaseOrder(c, id, true)); }
export async function returnOrderAction(id: number, note: string) { return run((c) => po.decidePurchaseOrder(c, id, false, note)); }
export async function closeOrderAction(id: number, reason: string) { return run((c) => po.closePurchaseOrder(c, id, reason)); }
export async function receiveAction(id: number, v: V) { return run((c) => po.receiveGoods(c, id, { date: v.date, deliveryNote: str(v.deliveryNote), locationId: num(v.locationId), quantities: Object.fromEntries(Object.entries(v).filter(([k]) => k.startsWith("q_")).map(([k, q]) => [Number(k.slice(2)), amt(q)])) })); }
export async function reverseReceiptAction(id: number, date: string, reason: string) { return run((c) => po.reverseReceipt(c, id, date, reason)); }
export async function billOrderAction(id: number, v: V) { return run((c) => bills.createBillFromPo(c, id, { billDate: v.billDate, supplierInvoiceNo: v.supplierInvoiceNo ?? "", supplierFbrInvoiceNo: str(v.supplierFbrInvoiceNo) })); }
export async function acceptPriceAction(billId: number, reason: string) { return run((c) => bills.acceptPriceDifference(c, billId, reason)); }
export async function paymentRunAction(v: V) { return run((c) => paymentRun(c, { bankAccountId: Number(v.bankAccountId), paymentDate: v.paymentDate, billIds: Object.keys(v).filter((k) => k.startsWith("bill_")).map((k) => Number(k.slice(5))) })); }

// ── Expenses ──
export async function saveClaimAction(id: number | null, h: V, lines: V[]) {
  return run((c) => exp.saveClaim(c, { employee: h.employee ?? "", departmentId: num(h.departmentId), projectId: num(h.projectId), purpose: h.purpose ?? "", claimDate: h.claimDate, advanceId: num(h.advanceId),
    lines: lines.map((l) => ({ expenseDate: l.expenseDate, categoryId: Number(l.categoryId), description: l.description, receiptNo: str(l.receiptNo), amount: amt(l.amount) })) }, id ?? undefined));
}
export async function submitClaimAction(id: number) { return run((c) => exp.submitClaim(c, id)); }
export async function approveClaimAction(id: number) { return run((c) => exp.decideClaim(c, id, true)); }
export async function returnClaimAction(id: number, note: string) { return run((c) => exp.decideClaim(c, id, false, note)); }
export async function payClaimAction(id: number, v: V) { return run((c) => exp.payClaim(c, id, { date: v.date, bankAccountId: Number(v.bankAccountId) })); }
export async function giveAdvanceAction(v: V) { return run((c) => exp.giveAdvance(c, { employee: v.employee ?? "", purpose: v.purpose ?? "", date: v.date, amount: amt(v.amount), bankAccountId: Number(v.bankAccountId) })); }
export async function returnAdvanceAction(v: V) { return run((c) => exp.returnAdvance(c, Number(v.advanceId), { date: v.date, amount: amt(v.amount), bankAccountId: Number(v.bankAccountId) })); }
export async function saveExpenseCategoryAction(v: V) { return run((c) => exp.saveExpenseCategory(c, { id: num(v.id), name: v.name ?? "", accountId: Number(v.accountId), lineLimit: amt(v.lineLimit) || null, receiptAbove: amt(v.receiptAbove) || null, isActive: v.isActive === "on" })); }

// ── Credit control ──
export async function addNoteAction(partyId: number, v: V) { return run((c) => credit.addNote(c, { partyId, invoiceId: num(v.invoiceId), kind: v.kind as credit.NoteKind, note: v.note ?? "", promiseDate: str(v.promiseDate), amount: amt(v.amount) || null })); }
export async function resolveDisputeAction(id: number, outcome: string) { return run((c) => credit.resolveDispute(c, id, outcome)); }
export async function holdAction(partyId: number, reason: string) { return run((c) => credit.setHold(c, partyId, true, reason)); }
export async function releaseHoldAction(partyId: number) { return run((c) => credit.setHold(c, partyId, false)); }
export async function writeOffAction(v: V) { return run((c) => credit.writeOff(c, Number(v.invoiceId), { date: v.date, amount: amt(v.amount), reason: v.reason ?? "" })); }
export async function runEclAction(asOf: string, rates: V) { return run((c) => credit.runEcl(c, asOf, rates)); }

// ── Close ──
export async function startCloseAction(periodId: number) { return run((c) => close.startClose(c, periodId)); }
export async function completeTaskAction(id: number) { return run((c) => close.completeTask(c, id)); }
export async function reopenTaskAction(id: number) { return run((c) => close.reopenTask(c, id)); }
export async function saveTaskAction(periodId: number, v: V) { return run((c) => close.saveTask(c, { id: num(v.id), periodId, title: v.title ?? "", ownerId: num(v.ownerId), dueDate: str(v.dueDate) })); }
export async function reverseAccrualsAction(asOf: string) { return run((c) => processAutoReversals(c, asOf)); }
export async function signReconAction(periodId: number, area: string, explanation?: string) { return run((c) => close.signRecon(c, periodId, area, explanation)); }
export async function reviewReconAction(periodId: number, area: string) { return run((c) => close.reviewRecon(c, periodId, area)); }
export async function closeYearAction(id: number) { return run((c) => close.closeYear(c, id)); }
export async function undoYearEndAction(id: number, reason: string) { return run((c) => close.undoYearEnd(c, id, reason)); }
export async function addNextYearAction() { return run((c) => close.addNextYear(c)); }
export async function addEarlierYearsAction(count: string) { return run((c) => close.addEarlierYears(c, Number(count))); }
export async function openAllPeriodsAction(reason: string) { return run((c) => close.openAllPeriods(c, String(reason ?? ""))); }
export async function closeYearMonthsAction(id: number) { return run((c) => close.closeYearMonths(c, Number(id))); }

// ── Currencies ──
export async function saveRateAction(v: V) { return run((c) => fx.saveRate(c, { currency: v.currency, date: v.date, rate: amt(v.rate), source: str(v.source) })); }
export async function revalueAction(v: V) { return run((c) => fx.revalueBank(c, { bankAccountId: Number(v.bankAccountId), date: v.date, foreignBalance: amt(v.foreignBalance) })); }

// ── Journals and files ──
export async function importJournalsAction(text: string) { return run((c) => importJournals(c, text)); }
export async function copyJournalAction(id: number, date: string) { return run((c) => copyJournal(c, id, date)); }
export async function addFileAction(entity: string, id: number, form: FormData) {
  return run(async (c) => {
    const page = await files.pageOf(c, entity, id);
    if (!page || !canOpen(page, c.responsibilities, c.role)) throw new DomainError("You cannot add files here.", "forbidden");
    const f = form.get("file"); if (!(f instanceof File)) throw new DomainError("Choose a file.");
    return files.addAttachment(c, entity, id, { name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
  });
}
export async function removeFileAction(id: number) { return run((c) => files.removeAttachment(c, id)); }

// ── Items and stock ──
export async function saveItemAction(id: number | null, v: V) {
  return run((c) => saveItem(c, { code: v.code ?? "", name: v.name ?? "", kind: v.kind as "goods", hsCode: str(v.hsCode), uom: str(v.uom), taxCategory: v.taxCategory as "standard", retailPrice: amt(v.retailPrice) || null, defaultPrice: amt(v.defaultPrice) || null,
    revenueAccountId: num(v.revenueAccountId), expenseAccountId: num(v.expenseAccountId), stocked: v.stocked === "on", inventoryAccountId: num(v.inventoryAccountId), cogsAccountId: num(v.cogsAccountId), costing: str(v.costing), reorderLevel: amt(v.reorderLevel) || null, isActive: v.active !== "no" }, id ?? undefined));
}
export async function createStockDocAction(kind: stk.DocKind, lines: V[], h: V) {
  const [type, id] = (h.delivery ?? "").split(":");
  return run((c) => stk.createStockDoc(c, { kind, docDate: h.docDate, locationId: num(h.locationId), toLocationId: num(h.toLocationId), accountId: num(h.accountId), departmentId: num(h.departmentId), reason: h.reason ?? "", alreadyInLedger: h.alreadyInLedger === "on",
    method: h.method === "quantity" ? "quantity" : "value", amount: amt(h.amount) || null, receiptId: type === "goods_receipt" ? num(id) : null, billId: type === "ap_bill" ? num(id) : null, lines: lines.map((l) => ({ itemId: num(l.itemId), quantity: amt(l.quantity), unitCost: amt(l.unitCost) })) }));
}
const counted = (v: V) => Object.fromEntries(Object.entries(v).filter(([k]) => k.startsWith("c_")).map(([k, x]) => [Number(k.slice(2)), amt(x)]));
export async function saveCountAction(id: number, v: V) { return run((c) => stk.saveCount(c, id, counted(v), false)); }
export async function submitCountAction(id: number) { return run((c) => stk.submitCount(c, id)); }
export async function approveStockDocAction(id: number) { return run((c) => stk.decideStockDoc(c, id, true)); }
export async function returnStockDocAction(id: number, note: string) { return run((c) => stk.decideStockDoc(c, id, false, note)); }
export async function cancelStockDocAction(id: number, reason: string) { return run((c) => stk.cancelStockDoc(c, id, reason)); }
export async function reverseStockDocAction(id: number, date: string, reason: string) { return run((c) => stk.reverseStockDoc(c, id, date, reason)); }
export async function supplierReturnAction(billId: number, v: V) {
  return run((c) => bills.createSupplierNote(c, billId, { date: v.date, noteNo: v.noteNo ?? "", goodsMoved: v.effect !== "price", lines: Object.entries(v).filter(([k, x]) => k.startsWith("q_") && amt(x)).map(([k, x]) => ({ lineId: Number(k.slice(2)), quantity: amt(x), unitPrice: amt(v[`p_${k.slice(2)}`]) })) }));
}
