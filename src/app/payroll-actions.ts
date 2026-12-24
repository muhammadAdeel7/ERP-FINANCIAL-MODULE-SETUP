"use server";
/** Payroll actions. Pay is confidential, so each one also needs a responsibility that includes payroll, not only the right role. */
import { run } from "@/lib/run-action";
import { canOpen } from "@/lib/responsibilities";
import { DomainError } from "@/domain/core/errors";
import * as people from "@/domain/pay/people";
import * as pay from "@/domain/pay/runs";

type V = Record<string, string>;
const num = (v?: string) => (v ? Number(v) : null);
const amt = (v?: string) => (v ?? "").replace(/,/g, "").trim();
const go: typeof run = (fn, opts) => run((c) => { if (!canOpen("/pay/runs", c.responsibilities, c.role)) throw new DomainError("You do not have access to payroll.", "forbidden"); return fn(c); }, opts);
const picked = (v: V, prefix: string) => Object.entries(v).filter(([k, x]) => k.startsWith(prefix) && amt(x)).map(([k, x]) => ({ id: Number(k.slice(prefix.length)), amount: amt(x) }));
const salary = (v: V): people.SalaryInput => ({ from: v.salaryFrom, basic: amt(v.basic), items: picked(v, "i_").map((x) => ({ componentId: x.id, amount: x.amount })), reason: v.reason });

export async function saveEmployeeAction(id: number | null, v: V) {
  return go((c) => people.saveEmployee(c, { code: v.code ?? "", name: v.name ?? "", cnic: v.cnic, designation: v.designation, departmentId: num(v.departmentId), locationId: num(v.locationId), joinDate: v.joinDate, leaveDate: v.leaveDate || null, bankName: v.bankName, iban: v.iban,
    eobi: v.eobi === "on", eobiNo: v.eobiNo, sessi: v.sessi === "on", pfEmployee: v.pfEmployee, pfEmployer: v.pfEmployer, gratuity: v.gratuity === "on", openingYear: num(v.openingYear), openingTaxable: amt(v.openingTaxable), openingTax: amt(v.openingTax), openingGratuity: amt(v.openingGratuity) }, id, id ? undefined : salary(v)));
}
export async function changeSalaryAction(id: number, v: V) { return go((c) => people.changeSalary(c, id, salary(v))); }
export async function savePayItemAction(v: V) { return go((c) => people.saveComponent(c, { id: num(v.id), name: v.name ?? "", kind: v.kind, tax: v.tax, accountId: Number(v.accountId), isActive: v.active !== "no" })); }
export async function saveRatesAction(v: V) {
  return go((c) => people.saveRates(c, { from: v.from, slabs: Array.from({ length: 10 }, (_, i) => ({ over: amt(v[`over_${i}`]), rate: amt(v[`rate_${i}`]) })), eobiWage: amt(v.eobiWage), eobiEmployer: v.eobiEmployer, eobiEmployee: v.eobiEmployee, sessiRate: v.sessiRate, sessiLimit: amt(v.sessiLimit), note: v.note }));
}
export async function createRunAction(v: V) { return go((c) => pay.createRun(c, { month: v.month, journalDate: v.journalDate || null })); }
export async function refreshRunAction(id: number) { return go((c) => pay.refreshRun(c, id)); }
export async function saveSlipAction(id: number, h: V, lines: V[]) {
  return go((c) => pay.saveSlip(c, id, { unpaidDays: h.unpaidDays, items: lines.map((l) => ({ componentId: Number(l.componentId) || 0, amount: amt(l.amount) })), advances: picked(h, "a_").map((x) => ({ advanceId: x.id, amount: x.amount })), taxManual: amt(h.taxManual), taxReason: h.taxReason }));
}
export async function submitRunAction(id: number) { return go((c) => pay.submitRun(c, id)); }
export async function approveRunAction(id: number) { return go((c) => pay.decideRun(c, id, true)); }
export async function returnRunAction(id: number, note: string) { return go((c) => pay.decideRun(c, id, false, note)); }
export async function cancelRunAction(id: number, reason: string) { return go((c) => pay.cancelRun(c, id, reason)); }
export async function reverseRunAction(id: number, date: string, reason: string) { return go((c) => pay.reverseRun(c, id, date, reason)); }
export async function payRunAction(id: number, v: V) {
  return go((c) => pay.payRun(c, id, { kind: v.kind, date: v.date, bankAccountId: Number(v.bankAccountId), reference: v.reference, slipIds: v.kind === "salary" ? Object.keys(v).filter((k) => k.startsWith("s_")).map((k) => Number(k.slice(2))) : undefined }));
}
export async function cancelPayrollPaymentAction(id: number, date: string, reason: string) { return go((c) => pay.cancelPayrollPayment(c, id, date, reason)); }
