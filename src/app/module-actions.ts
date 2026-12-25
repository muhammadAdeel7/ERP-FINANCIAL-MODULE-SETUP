"use server";
/** Server actions for projects, joint ventures, group accounts, costing, manufacturing, contracts, audits, planning, registers and access. Each service checks the user's rights itself. */
import { run } from "@/lib/run-action";
import { today } from "@/lib/lookups";
import { canOpen } from "@/lib/responsibilities";
import { DomainError } from "@/domain/core/errors";
import * as prj from "@/domain/projects";
import * as jv from "@/domain/joint-ventures";
import * as grp from "@/domain/consolidation";
import * as cost from "@/domain/cost";
import * as mfg from "@/domain/inv/manufacturing";
import * as con from "@/domain/ar/contracts";
import * as adv from "@/domain/ar/advances";
import * as rin from "@/domain/ar/recurring";
import * as fae from "@/domain/fa/events";
import * as hub from "@/domain/gl/hub";
import * as boards from "@/domain/dashboards";
import { cleanBoard } from "@/lib/board-fields";
import * as aud from "@/domain/audits";
import * as plan from "@/domain/planning";
import * as rep from "@/domain/report-builder";
import * as reg from "@/domain/registers";
import * as wf from "@/domain/workflow";
import * as tre from "@/domain/cm/treasury";
import * as api from "@/domain/api";
import { postDeferredTax } from "@/domain/tax/deferred";
import { reversePayment } from "@/domain/ap/payments";

type V = Record<string, string>;
const num = (v?: string) => (v ? Number(v) : null);
const str = (v?: string) => (v?.trim() ? v.trim() : null);
const amt = (v?: string) => (v ?? "").replace(/,/g, "").trim();

// ── Projects ──
export async function saveProjectAction(id: number | null, v: V) { return run((c) => prj.saveProject(c, { id, code: v.code ?? "", name: v.name ?? "", customerId: num(v.customerId), manager: str(v.manager), departmentId: num(v.departmentId), startDate: v.startDate, endDate: str(v.endDate), contractValue: amt(v.contractValue), forecastCost: amt(v.forecastCost) || null, status: v.status })); }
export async function closeProjectAction(id: number, closed: boolean) { return run((c) => prj.setProjectClosed(c, id, closed, today())); }
export async function projectBudgetAction(id: number, _h: V, lines: V[]) { return run(async (c) => { await prj.saveProjectBudget(c, id, lines.map((l) => ({ accountId: Number(l.accountId), amount: amt(l.amount) }))); return id; }); }
export async function saveTaskItemAction(projectId: number, v: V) { return run((c) => prj.saveTask(c, projectId, { id: num(v.id), name: v.name ?? "", dueDate: str(v.dueDate), progress: amt(v.progress), billAmount: amt(v.billAmount) })); }
export async function billMilestoneAction(taskId: number) { return run((c) => prj.billMilestone(c, taskId, today())); }
export async function enterTimeAction(v: V) { return run((c) => prj.enterTime(c, { projectId: Number(v.projectId), taskId: num(v.taskId), workDate: v.workDate, person: v.person ?? "", hours: amt(v.hours), costRate: amt(v.costRate), billable: v.billable === "yes", note: str(v.note) })); }
export async function decideTimeAction(id: number, ok: boolean) { return run((c) => prj.decideTime(c, id, ok)); }
export async function capitaliseAction(id: number, v: V) { return run((c) => prj.capitalise(c, id, { categoryId: Number(v.categoryId), date: v.date, description: v.description ?? "", residualValue: amt(v.residualValue), lifeMonths: num(v.lifeMonths) })); }

// ── Joint ventures ──
export async function saveVentureAction(id: number | null, h: V, lines: V[]) { return run((c) => jv.saveVenture(c, { code: h.code ?? "", name: h.name ?? "", projectId: Number(h.projectId), agreementRef: str(h.agreementRef), startDate: h.startDate, endDate: str(h.endDate), partners: lines.map((l) => ({ partyId: Number(l.partyId), share: amt(l.share) })) }, id)); }
export async function billPartnersAction(id: number, v: V) { return run((c) => jv.billPartners(c, id, v.date)); }
export async function settlePartnerAction(id: number, v: V) { return run((c) => jv.settlePartner(c, id, { partyId: Number(v.partyId), date: v.date, amount: amt(v.amount), bankAccountId: Number(v.bankAccountId) })); }
export async function endVentureAction(id: number) { return run((c) => jv.endVenture(c, id, today())); }

// ── Group accounts ──
export async function saveEntityAction(id: number | null, v: V) { return run((c) => grp.saveEntity(c, { id, code: v.code ?? "", name: v.name ?? "", ownership: amt(v.ownership), method: v.method, currency: v.currency ?? "", acquiredOn: v.acquiredOn, investmentCost: amt(v.investmentCost), investmentAccountId: num(v.investmentAccountId), netAssetsAcquired: amt(v.netAssetsAcquired), accountMap: v.accountMap })); }
export async function createRunAction(v: V) { return run((c) => grp.createRun(c, { fromDate: v.fromDate, asOf: v.asOf })); }
export async function savePackAction(runId: number, v: V) { return run((c) => grp.savePack(c, runId, { entityId: Number(v.entityId), text: v.text ?? "", closingRate: amt(v.closingRate), averageRate: amt(v.averageRate), equityRate: amt(v.equityRate) })); }
export async function addAdjustmentAction(runId: number, h: V, lines: V[]) { return run((c) => grp.addAdjustment(c, runId, { description: h.description ?? "", lines: lines.map((l) => ({ code: l.code, debit: amt(l.debit), credit: amt(l.credit) })) })); }
export async function removeAdjustmentAction(id: number) { return run((c) => grp.removeAdjustment(c, id)); }
export async function submitRunAction(id: number) { return run((c) => grp.submitRun(c, id)); }
export async function decideRunAction(id: number, ok: boolean, note?: string) { return run((c) => grp.decideRun(c, id, ok, note)); }

// ── Cost accounting ──
export async function saveAllocationAction(h: V, lines: V[]) { return run((c) => cost.saveAllocation(c, { name: h.name ?? "", sourceDepartmentId: Number(h.sourceDepartmentId), accountFrom: h.accountFrom ?? "", accountTo: h.accountTo ?? "", basis: h.basis, driver: str(h.driver), targets: lines.map((l) => ({ departmentId: Number(l.departmentId), value: amt(l.value) })) })); }
export async function removeAllocationAction(id: number) { return run((c) => cost.removeAllocation(c, id)); }
export async function runAllocationAction(ruleId: number, periodId: number) { return run((c) => cost.runAllocation(c, ruleId, periodId)); }
export async function reverseAllocationAction(id: number, reason: string) { return run((c) => cost.reverseAllocation(c, id, reason)); }
export async function saveCentreAction(id: number, v: V) { return run((c) => cost.saveCentre(c, id, { kind: v.kind, parentId: num(v.parentId) })); }
export async function behaviourAction(id: number, b: string) { return run((c) => cost.setBehaviour(c, id, b)); }

// ── Manufacturing ──
export async function saveBomAction(h: V, lines: V[]) { return run((c) => mfg.saveBom(c, { itemId: Number(h.itemId), outputQty: amt(h.outputQty), labourHours: amt(h.labourHours), labourRate: amt(h.labourRate), overheadRate: amt(h.overheadRate), lines: lines.map((l) => ({ itemId: Number(l.itemId), quantity: amt(l.quantity), scrapPercent: amt(l.scrapPercent), standardCost: amt(l.standardCost) })) })); }
export async function createWorkOrderAction(v: V) { return run((c) => mfg.createWorkOrder(c, { bomId: Number(v.bomId), locationId: Number(v.locationId), orderDate: v.orderDate, dueDate: str(v.dueDate), quantity: amt(v.quantity) })); }
export async function issueAction(id: number, v: V) { return run((c) => mfg.issueMaterials(c, id, v.date, Object.entries(v).filter(([k]) => k.startsWith("q_")).map(([k, q]) => ({ itemId: Number(k.slice(2)), quantity: amt(q) })))); }
export async function labourAction(id: number, v: V) { return run((c) => mfg.addLabour(c, id, { date: v.date, hours: amt(v.hours), rate: amt(v.rate) })); }
export async function outputAction(id: number, v: V) { return run((c) => mfg.receiveOutput(c, id, { date: v.date, good: amt(v.good), scrapped: amt(v.scrapped) })); }
export async function completeOrderAction(id: number, date: string) { return run((c) => mfg.completeWorkOrder(c, id, date)); }

// ── Revenue contracts ──
export async function createContractAction(h: V, lines: V[]) { return run((c) => con.createContract(c, { name: h.name ?? "", customerId: Number(h.customerId), projectId: num(h.projectId), startDate: h.startDate, endDate: h.endDate, price: amt(h.price), obligations: lines.map((l) => ({ description: l.description, method: l.method, standalonePrice: amt(l.standalonePrice), revenueAccountId: Number(l.revenueAccountId), startDate: str(l.startDate), endDate: str(l.endDate) })) })); }
export async function progressAction(id: number, v: string) { return run((c) => con.setProgress(c, id, amt(v))); }
export async function recogniseAction(id: number, v: V) { return run((c) => con.recognise(c, id, v.date)); }
export async function billContractAction(id: number, v: V) { return run((c) => con.billContract(c, id, { date: v.date, amount: amt(v.amount), description: v.description })); }
export async function modifyContractAction(id: number, v: V) { return run((c) => con.modifyContract(c, id, { price: amt(v.price), endDate: v.endDate, date: v.date, reason: v.reason ?? "" })); }
export async function cancelContractAction(id: number, reason: string) { return run((c) => con.cancelContract(c, id, today(), reason)); }

// ── Receipts, advances and payments ──
export async function applyAdvanceAction(id: number, v: V) { return run((c) => adv.applyAdvance(c, id, { invoiceId: Number(v.invoiceId), date: v.date, amount: amt(v.amount) })); }
export async function refundAdvanceAction(id: number, v: V) { return run((c) => adv.refundAdvance(c, id, { date: v.date, amount: amt(v.amount), bankAccountId: Number(v.bankAccountId), reason: v.reason ?? "" })); }
export async function undoReceiptAction(id: number, v: V) { return run((c) => adv.reverseReceipt(c, id, v.date, v.reason ?? "")); }
export async function reversePaymentAction(id: number, v: V) { return run((c) => reversePayment(c, id, v.date, v.reason ?? "")); }
export async function saveRecurringInvoiceAction(h: V, lines: V[]) { return run((c) => rin.saveRecurringInvoice(c, { name: h.name ?? "", customerId: Number(h.customerId), locationId: num(h.locationId), projectId: num(h.projectId), frequency: h.frequency, nextDate: h.nextDate, endDate: str(h.endDate), lines: lines.map((l) => ({ itemId: num(l.itemId), description: l.description, quantity: amt(l.quantity), unitPrice: amt(l.unitPrice) })) })); }
export async function setRecurringInvoiceAction(id: number, on: boolean) { return run((c) => rin.setRecurringInvoice(c, id, on)); }
export async function runRecurringInvoicesAction() { return run(async (c) => { const r = await rin.runRecurringInvoices(c, today()); if (r.problems.length) throw new DomainError(`${r.created} created. ${r.problems.join(" ")}`); return r.created; }); }

// ── Fixed assets ──
export async function changeValueAction(id: number, v: V) { const fn = { revalue: fae.revalue, impair: fae.impair, restore: fae.restoreImpairment }[v.kind]; return run((c) => { if (!fn) throw new DomainError("Choose what to do."); return fn(c, id, { date: v.date, newValue: amt(v.newValue), reason: v.reason ?? "" }); }); }
export async function transferAssetAction(id: number, v: V) { return run((c) => fae.transfer(c, id, { date: v.date, departmentId: num(v.departmentId), locationId: num(v.locationId), custodian: str(v.custodian), reason: v.reason ?? "" })); }
export async function reclassifyAction(id: number, v: V) { return run((c) => fae.reclassify(c, id, { date: v.date, categoryId: Number(v.categoryId), reason: v.reason ?? "" })); }
export async function splitAssetAction(id: number, v: V) { return run((c) => fae.split(c, id, { date: v.date, cost: amt(v.cost), description: v.description ?? "", tagNo: str(v.tagNo) })); }
export async function usageAction(id: number, v: V) { return run((c) => fae.recordUsage(c, id, Number(v.periodId), amt(v.units))); }

// ── Accounting hub ──
export async function saveHubRuleAction(h: V, lines: V[]) { return run((c) => hub.saveHubRule(c, { eventType: h.eventType ?? "", description: h.description ?? "", lines: lines.map((l) => ({ side: l.side === "credit" ? "credit" : "debit", account: l.account, field: l.field ?? "", percent: amt(l.percent) || undefined, department: str(l.department) ?? undefined })) })); }
export async function stopHubRuleAction(id: number) { return run((c) => hub.stopHubRule(c, id)); }
export async function importEventsAction(text: string) { return run(async (c) => { const r = await hub.receiveEvents(c, "file", hub.parseEvents(text)); if (r.errors) throw new DomainError(`${r.posted} posted, ${r.errors} need attention (see the list), ${r.duplicates} already received.`); return r.posted; }); }
export async function retryEventsAction() { return run((c) => hub.processEvents(c)); }
export async function ignoreEventAction(id: number, reason: string) { return run((c) => hub.ignoreEvent(c, id, reason)); }

// ── Audits ──
export async function createAuditAction(v: V) { return run((c) => aud.createAudit(c, { title: v.title ?? "", kind: v.kind, scope: v.scope ?? "", leadAuditor: v.leadAuditor ?? "", fromDate: v.fromDate, toDate: v.toDate, dueDate: str(v.dueDate) })); }
export async function addAuditItemAction(id: number, v: V) { return run((c) => aud.addItem(c, id, { kind: v.kind, title: v.title ?? "", detail: str(v.detail), risk: str(v.risk), recommendation: str(v.recommendation), assignedTo: str(v.assignedTo), dueDate: str(v.dueDate) })); }
export async function respondAction(id: number, v: V) { return run((c) => aud.respond(c, id, { response: v.response ?? "", action: str(v.action), actionDue: str(v.actionDue) })); }
export async function finishItemAction(id: number, done: boolean) { return run((c) => aud.finishItem(c, id, done, today())); }
export async function followUpAction(id: number) { return run((c) => aud.followUp(c, id, today())); }
export async function closeAuditAction(id: number, v: V) { return run((c) => aud.closeAudit(c, id, v.conclusion ?? "", today())); }

// ── Planning and reports ──
export async function saveScenarioAction(id: number | null, v: V) { return run((c) => plan.saveScenario(c, { id, name: v.name ?? "", kind: v.kind, startDate: v.startDate, months: Number(v.months), note: str(v.note), drivers: { revenueGrowth: amt(v.revenueGrowth), costOfSales: amt(v.costOfSales), costGrowth: amt(v.costGrowth), oneOff: amt(v.oneOff), collectionDays: amt(v.collectionDays), paymentDays: amt(v.paymentDays), capex: amt(v.capex) } })); }
export async function removeScenarioAction(id: number) { return run((c) => plan.removeScenario(c, id)); }
export async function saveReportAction(definition: Record<string, unknown>, v: V) { return run((c) => rep.saveReport(c, v.name ?? "", rep.cleanDef(definition))); }
export async function deleteReportAction(id: number) { return run((c) => rep.deleteReport(c, id)); }
export async function saveBoardAction(v: boards.BoardInput) { return run((c) => boards.saveBoard(c, v)); }
export async function deleteBoardAction(id: number) { return run((c) => boards.deleteBoard(c, id)); }
/** Works out unsaved items for the dashboard maker; nothing is stored. */
export async function previewBoardAction(definition: unknown) { return run((c) => boards.runBoard(c, cleanBoard(definition)), { refresh: false }); }

// ── Registers: who may open the list may use it ──
type C = Parameters<typeof reg.saveRecord>[0] & { responsibilities: string[] };
const mayUse = (c: C, register: string) => { if (!reg.isRegister(register) || !canOpen(`/registers/${register}`, c.responsibilities, c.role)) throw new DomainError("This register is not in your responsibilities.", "forbidden"); };
export async function saveRecordAction(register: string, id: number | null, v: V) { return run((c) => { mayUse(c, register); const { title, dueDate, amount, status, ...data } = v; return reg.saveRecord(c, register, { title: title ?? "", dueDate: str(dueDate), amount: amt(amount) || null, status, data }, id); }); }
export async function approveRecordAction(id: number) { return run(async (c) => { mayUse(c, (await reg.registerOf(c, id)) ?? ""); await reg.approveRecord(c, id); }); }

// ── Approval rules, delegation, API keys ──
export async function saveRuleAction(v: V) { return run((c) => wf.saveRule(c, { document: v.document, kind: v.kind, level: Number(v.level || 1), amount: amt(v.amount), departmentId: num(v.departmentId), userId: num(v.userId), slaDays: num(v.slaDays) })); }
export async function removeRuleAction(id: number) { return run((c) => wf.removeRule(c, id)); }
export async function delegateAction(v: V) { return run((c) => wf.delegate(c, { toUserId: Number(v.toUserId), startDate: v.startDate, endDate: v.endDate, reason: v.reason ?? "" })); }
export async function endDelegationAction(id: number) { return run((c) => wf.endDelegation(c, id)); }
export async function createKeyAction(v: V) { return run((c) => api.createKey(c, { name: v.name ?? "", canWrite: v.canWrite === "yes", expiresOn: str(v.expiresOn) }, today())); }
export async function revokeKeyAction(id: number) { return run((c) => api.revokeKey(c, id)); }

// ── Cash and deferred tax ──
export async function countCashAction(v: V) { return run((c) => tre.countCash(c, { bankAccountId: Number(v.bankAccountId), date: v.date, counted: amt(v.counted), countedBy: v.countedBy ?? "", explanation: str(v.explanation) })); }
export async function deferredTaxAction(asOf: string, rate: string) { return run((c) => postDeferredTax(c, asOf, rate)); }
