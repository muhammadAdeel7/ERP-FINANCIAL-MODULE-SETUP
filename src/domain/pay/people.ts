/** Employees, their salaries, the pay items they can have, and the tax and contribution rates. */
import { and, asc, desc, eq, inArray, ne } from "drizzle-orm";
import { accounts, bankAccounts, departments, employeeSalaries, employees, locations, payComponents, payrollRates, payrollRuns, payslips, type TaxSlab } from "@/db/schema";
import type { Tx } from "@/db/client";
import type { Ctx } from "../core/context";
import { assert, translateDbError } from "../core/errors";
import { audit } from "../core/audit";
import { isDate } from "../core/dates";
import { requirePermission } from "../core/permissions";
import { ibanValid } from "../cm/cash";
import { D } from "../money";
import { stockAccountIds } from "../gl/journals";
import { employedDays, monthStart, taxYearOf, yearTax } from "./calc";

/** System accounts payroll posts to. */
export const PAY = { salary: "6000", payable: "2300", tax: "2170", eobi: "2310", sessi: "2320", pf: "2330", gratuity: "2370", eobiCost: "6010", sessiCost: "6020", pfCost: "6030", advances: "1130" } as const;
export const isMonth = (m: unknown): m is string => typeof m === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(m);

/** An amount in rupees and paisa; blank is zero unless it is required. */
export function amount(v: string | null | undefined, what: string, o: { positive?: boolean } = {}) {
  const s = (v ?? "").replace(/,/g, "").trim(); if (!s && !o.positive) return "0.00";
  assert(/^\d{1,13}(\.\d{1,2})?$/.test(s), `${what}: enter an amount in rupees.`); assert(!o.positive || D(s).gt(0), `${what}: enter an amount above zero.`);
  return D(s).toFixed(2);
}
const percent = (v: string | null | undefined, what: string) => { const s = v?.trim() || "0"; assert(/^\d{1,3}(\.\d{1,4})?$/.test(s) && D(s).lte(100), `${what}: enter a percentage from 0 to 100.`); return D(s).toFixed(4); };

/** The latest month already posted for an employee: pay for it can no longer change. */
async function postedSlips(tx: Tx, employeeId: number) {
  return tx.select({ month: payrollRuns.month, employedDays: payslips.employedDays }).from(payslips).innerJoin(payrollRuns, eq(payrollRuns.id, payslips.runId)).where(and(eq(payslips.employeeId, employeeId), inArray(payrollRuns.status, ["pending_approval", "posted"]))).orderBy(desc(payrollRuns.month));
}

export interface SalaryInput { from: string; basic: string; items: { componentId: number; amount: string }[]; reason?: string | null }
export interface EmployeeInput {
  code: string; name: string; cnic?: string | null; designation?: string | null; departmentId?: number | null; locationId?: number | null; joinDate: string; leaveDate?: string | null; bankName?: string | null; iban?: string | null;
  eobi?: boolean; eobiNo?: string | null; sessi?: boolean; pfEmployee?: string | null; pfEmployer?: string | null; gratuity?: boolean; openingYear?: number | null; openingTaxable?: string | null; openingTax?: string | null; openingGratuity?: string | null;
}

async function putSalary(tx: Tx, ctx: Ctx, employeeId: number, joinDate: string, i: SalaryInput) {
  assert(isMonth(i.from), "Choose the month the salary starts."); assert(i.from >= joinDate.slice(0, 7), "The salary cannot start before the employee joined.");
  const last = (await postedSlips(tx, employeeId))[0]; assert(!last || i.from > last.month, `Pay for ${last?.month} is already posted or waiting for approval. Start the new salary in a later month.`);
  const basic = amount(i.basic, "Basic pay", { positive: true }), given = i.items.filter((x) => D(amount(x.amount, "Pay item")).gt(0));
  const comps = await tx.select().from(payComponents).where(eq(payComponents.companyId, ctx.companyId));
  assert(given.every((x) => comps.some((c) => c.id === x.componentId)), "Choose a pay item from the list."); assert(new Set(given.map((x) => x.componentId)).size === given.length, "The same pay item appears twice.");
  const v = { basic, items: given.map((x) => ({ componentId: x.componentId, amount: amount(x.amount, "Pay item") })), reason: i.reason?.trim() || null, createdBy: ctx.userId };
  const [old] = await tx.select().from(employeeSalaries).where(and(eq(employeeSalaries.employeeId, employeeId), eq(employeeSalaries.effectiveFrom, monthStart(i.from))));
  await tx.insert(employeeSalaries).values({ ...v, employeeId, effectiveFrom: monthStart(i.from) }).onConflictDoUpdate({ target: [employeeSalaries.employeeId, employeeSalaries.effectiveFrom], set: v });
  const names = (x: { items: { componentId: number; amount: string }[] }) => x.items.map((y) => `${comps.find((c) => c.id === y.componentId)?.name} ${y.amount}`).join(", ");
  await audit(tx, ctx, { entity: "employee", entityId: employeeId, action: "salary", oldValues: old ? { salaryFrom: i.from, basic: old.basic, payItems: names(old) } : undefined, newValues: { salaryFrom: i.from, basic, payItems: names(v) }, reason: v.reason });
}

export async function saveEmployee(ctx: Ctx, i: EmployeeInput, id?: number | null, salary?: SalaryInput) {
  requirePermission(ctx, "payroll.manage");
  assert(i.code?.trim() && i.name?.trim(), "Enter an employee number and a name."); assert(isDate(i.joinDate), "Enter the joining date.");
  assert(!i.leaveDate || (isDate(i.leaveDate) && i.leaveDate >= i.joinDate), "The leaving date must be on or after the joining date.");
  const cnic = i.cnic?.replace(/\D/g, "") ?? ""; assert(!cnic || cnic.length === 13, "A CNIC has 13 digits.");
  const iban = i.iban?.replace(/\s/g, "").toUpperCase() || null; assert(!iban || (/^PK\d{2}[A-Z]{4}\d{16}$/.test(iban) && ibanValid(iban)), "That IBAN is not valid. A Pakistani IBAN has 24 characters and starts with PK. Check it against the cheque book.");
  assert(!i.openingYear || (Number.isInteger(i.openingYear) && i.openingYear >= 2020 && i.openingYear <= 2100), "Enter the tax year, for example 2027.");
  const v = { code: i.code.trim(), name: i.name.trim(), cnic: cnic ? `${cnic.slice(0, 5)}-${cnic.slice(5, 12)}-${cnic.slice(12)}` : null, designation: i.designation?.trim() || null, departmentId: i.departmentId ?? null, locationId: i.locationId ?? null, joinDate: i.joinDate, leaveDate: i.leaveDate || null,
    bankName: i.bankName?.trim() || null, iban, eobi: !!i.eobi, eobiNo: i.eobiNo?.trim() || null, sessi: !!i.sessi, pfEmployee: percent(i.pfEmployee, "Employee's provident fund"), pfEmployer: percent(i.pfEmployer, "Company's provident fund"), gratuity: !!i.gratuity,
    openingYear: i.openingYear ?? null, openingTaxable: amount(i.openingTaxable, "Earlier taxable pay"), openingTax: amount(i.openingTax, "Earlier tax"), openingGratuity: amount(i.openingGratuity, "Gratuity already set aside") };
  assert((D(v.openingTaxable).isZero() && D(v.openingTax).isZero()) || v.openingYear, "Enter the tax year the earlier pay and tax belong to.");
  try {
    return await ctx.db.transaction(async (tx) => {
      const [old] = id ? await tx.select().from(employees).where(and(eq(employees.id, id), eq(employees.companyId, ctx.companyId))).for("update") : []; assert(!id || old, "Employee not found.");
      const others = await tx.select().from(employees).where(and(eq(employees.companyId, ctx.companyId), id ? ne(employees.id, id) : undefined));
      const same = (what: string, ok: (e: (typeof others)[number]) => boolean) => { const o = others.find(ok); assert(!o, `${what} already belongs to ${o?.name} (${o?.code}).`); };
      same(`Employee number ${v.code}`, (e) => e.code.toLowerCase() === v.code.toLowerCase());
      // Two people on one bank account or CNIC is the usual sign of a made-up employee.
      const overlap = (e: (typeof others)[number]) => !e.leaveDate || e.leaveDate >= v.joinDate;
      if (v.cnic) same("That CNIC", (e) => e.cnic === v.cnic && overlap(e)); if (v.iban) same("That IBAN", (e) => e.iban === v.iban && overlap(e));
      if (v.departmentId) assert((await tx.select().from(departments).where(and(eq(departments.id, v.departmentId), eq(departments.companyId, ctx.companyId)))).length, "Choose a department.");
      if (v.locationId) assert((await tx.select().from(locations).where(and(eq(locations.id, v.locationId), eq(locations.companyId, ctx.companyId)))).length, "Choose a location.");
      if (old) for (const p of await postedSlips(tx, old.id)) assert(employedDays(v, p.month) === p.employedDays, `Pay for ${p.month} is already posted or waiting for approval with ${p.employedDays} day(s) employed. Reverse that payroll before changing these dates.`);
      const [row] = old ? await tx.update(employees).set(v).where(eq(employees.id, old.id)).returning() : await tx.insert(employees).values({ ...v, companyId: ctx.companyId, createdBy: ctx.userId }).returning();
      await audit(tx, ctx, { entity: "employee", entityId: row.id, action: old ? "update" : "create", oldValues: old, newValues: row });
      if (!old) { assert(salary, "Enter the salary."); await putSalary(tx, ctx, row.id, v.joinDate, salary); }
      return row.id;
    });
  } catch (e) { translateDbError(e); }
}

export async function changeSalary(ctx: Ctx, employeeId: number, i: SalaryInput) {
  requirePermission(ctx, "payroll.manage"); assert(i.reason?.trim(), "Say why the salary is changing.");
  try {
    return await ctx.db.transaction(async (tx) => {
      const [e] = await tx.select().from(employees).where(and(eq(employees.id, employeeId), eq(employees.companyId, ctx.companyId))).for("update"); assert(e, "Employee not found.");
      await putSalary(tx, ctx, employeeId, e.joinDate, i);
    });
  } catch (e) { translateDbError(e); }
}

export async function listEmployees(ctx: Ctx) {
  const rows = await ctx.db.select({ e: employees, department: departments.name }).from(employees).leftJoin(departments, eq(departments.id, employees.departmentId)).where(eq(employees.companyId, ctx.companyId)).orderBy(asc(employees.code));
  const all = rows.length ? await ctx.db.select().from(employeeSalaries).where(inArray(employeeSalaries.employeeId, rows.map((r) => r.e.id))).orderBy(desc(employeeSalaries.effectiveFrom)) : [];
  return rows.map((r) => ({ ...r, salaries: all.filter((s) => s.employeeId === r.e.id) }));
}
export const getEmployee = async (ctx: Ctx, id: number) => (await listEmployees(ctx)).find((r) => r.e.id === id) ?? null;

// ───────────── Pay items ─────────────
export async function listComponents(ctx: Ctx) {
  return ctx.db.select({ c: payComponents, account: accounts }).from(payComponents).innerJoin(accounts, eq(accounts.id, payComponents.accountId)).where(eq(payComponents.companyId, ctx.companyId)).orderBy(desc(payComponents.kind), asc(payComponents.name));
}
export async function saveComponent(ctx: Ctx, i: { id?: number | null; name: string; kind: string; tax?: string; accountId: number; isActive: boolean }) {
  requirePermission(ctx, "payroll.manage");
  assert(i.name?.trim(), "Give the pay item a name."); assert(["earning", "deduction"].includes(i.kind), "Choose whether it is paid or deducted."); const tax = i.kind === "deduction" ? "taxable" : i.tax ?? "taxable"; assert(["taxable", "exempt", "medical"].includes(tax), "Choose how it is taxed.");
  try {
    return await ctx.db.transaction(async (tx) => {
      const [a] = await tx.select().from(accounts).where(and(eq(accounts.id, i.accountId || 0), eq(accounts.companyId, ctx.companyId))); assert(a?.isActive && !a.isControl, "Choose an account.");
      const kept: string[] = [PAY.payable, PAY.tax, PAY.eobi, PAY.sessi, PAY.pf, PAY.advances];
      const banks = await tx.select({ id: bankAccounts.glAccountId }).from(bankAccounts).where(eq(bankAccounts.companyId, ctx.companyId));
      assert(!kept.includes(a.code) && !banks.some((b) => b.id === a.id) && !(await stockAccountIds(tx, ctx.companyId)).has(a.id), `${a.code} ${a.name} is kept by another part of the system. Choose a different account.`);
      if (i.kind === "earning") assert(["operating_expense", "cost_of_sales"].includes(a.class) || ["2360", PAY.gratuity].includes(a.code), "Pay is charged to an expense account, or to the bonus or gratuity provision when it was set aside earlier.");
      else assert(["asset", "liability", "operating_expense", "other", "revenue"].includes(a.class) && a.code !== PAY.gratuity, "Choose the account the deduction is owed to or recovers.");
      const [old] = i.id ? await tx.select().from(payComponents).where(and(eq(payComponents.id, i.id), eq(payComponents.companyId, ctx.companyId))).for("update") : []; assert(!i.id || old, "Pay item not found.");
      assert(!old || old.kind === i.kind, "A pay item cannot change between paid and deducted. Add a new one.");
      const v = { name: i.name.trim(), kind: i.kind, tax, accountId: a.id, isActive: i.isActive };
      const [row] = old ? await tx.update(payComponents).set(v).where(eq(payComponents.id, old.id)).returning() : await tx.insert(payComponents).values({ ...v, companyId: ctx.companyId }).returning();
      await audit(tx, ctx, { entity: "pay_component", entityId: row.id, action: old ? "update" : "create", oldValues: old, newValues: row });
      return row.id;
    });
  } catch (e) { translateDbError(e); }
}

// ───────────── Rates ─────────────
export const listRates = (ctx: Ctx) => ctx.db.select().from(payrollRates).where(eq(payrollRates.companyId, ctx.companyId)).orderBy(desc(payrollRates.effectiveFrom));
export async function saveRates(ctx: Ctx, i: { from: string; slabs: { over: string; rate: string }[]; eobiWage?: string | null; eobiEmployer: string; eobiEmployee: string; sessiRate: string; sessiLimit?: string | null; note?: string | null }) {
  requirePermission(ctx, "payroll.manage"); assert(isMonth(i.from), "Choose the month the rates start.");
  const given = i.slabs.filter((s) => s.over?.trim() || s.rate?.trim()).map((s, n) => ({ over: amount(s.over, `Slab ${n + 1}, over`), rate: percent(s.rate, `Slab ${n + 1}, rate`) }));
  assert(given.length && D(given[0].over).isZero(), "The first slab starts at 0."); assert(given.every((s, n) => !n || D(s.over).gt(given[n - 1].over)), "Each slab must start above the one before it.");
  // The fixed amount of each slab is the tax on everything below it, so it is worked out rather than typed.
  const slabs: TaxSlab[] = []; for (const s of given) slabs.push({ over: D(s.over).toString(), fixed: slabs.length ? yearTax(D(s.over), slabs).toFixed(2) : "0", rate: D(s.rate).toString() });
  const v = { slabs, eobiWage: i.eobiWage?.trim() ? amount(i.eobiWage, "Wage for EOBI", { positive: true }) : null, eobiEmployer: percent(i.eobiEmployer, "EOBI, company"), eobiEmployee: percent(i.eobiEmployee, "EOBI, employee"), sessiRate: percent(i.sessiRate, "SESSI"), sessiLimit: i.sessiLimit?.trim() ? amount(i.sessiLimit, "SESSI wage limit", { positive: true }) : null, note: i.note?.trim() || null };
  try {
    return await ctx.db.transaction(async (tx) => {
      const effectiveFrom = monthStart(i.from), [old] = await tx.select().from(payrollRates).where(and(eq(payrollRates.companyId, ctx.companyId), eq(payrollRates.effectiveFrom, effectiveFrom)));
      const [row] = await tx.insert(payrollRates).values({ ...v, companyId: ctx.companyId, effectiveFrom }).onConflictDoUpdate({ target: [payrollRates.companyId, payrollRates.effectiveFrom], set: v }).returning();
      await audit(tx, ctx, { entity: "payroll_rates", entityId: row.id, action: old ? "update" : "create", oldValues: old, newValues: { name: `Payroll rates from ${effectiveFrom}`, ...row } });
      return row.id;
    });
  } catch (e) { translateDbError(e); }
}
/** The rates in force at the end of a month. The slabs must belong to that month's tax year. */
export async function ratesFor(tx: Tx, companyId: number, month: string) {
  const r = (await tx.select().from(payrollRates).where(eq(payrollRates.companyId, companyId))).filter((x) => x.effectiveFrom <= monthStart(month)).sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0];
  assert(r && taxYearOf(r.effectiveFrom.slice(0, 7)) === taxYearOf(month), `Enter the salary tax slabs for tax year ${taxYearOf(month)} first (Payroll, Tax and contribution rates).`);
  return r;
}

/** What a new company starts with; drizzle/0008_payroll.sql gives existing companies the same. */
export async function seedPayroll(tx: Tx, companyId: number) {
  const slabs = [["0", "0", "0"], ["600000", "0", "1"], ["1200000", "6000", "11"], ["2200000", "116000", "20"], ["3200000", "316000", "25"], ["4100000", "541000", "29"], ["5600000", "976000", "32"], ["7000000", "1424000", "35"]].map(([over, fixed, rate]) => ({ over, fixed, rate }));
  await tx.insert(payrollRates).values({ companyId, effectiveFrom: "2026-07-01", slabs, note: "Salary tax for July 2026 to June 2027" });
  const items = [["House rent allowance", "earning", "taxable", "6000"], ["Utilities allowance", "earning", "taxable", "6000"], ["Medical allowance", "earning", "medical", "6000"], ["Overtime", "earning", "taxable", "6000"], ["Bonus", "earning", "taxable", "6040"], ["Gratuity paid", "earning", "taxable", PAY.gratuity], ["Other deduction", "deduction", "taxable", "2050"]];
  const accs = await tx.select().from(accounts).where(eq(accounts.companyId, companyId));
  await tx.insert(payComponents).values(items.flatMap(([name, kind, tax, code]) => { const a = accs.find((x) => x.code === code); return a ? [{ companyId, name, kind, tax, accountId: a.id }] : []; }));
}
