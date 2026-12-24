/**
 * Monthly payroll. A run is prepared, checked by a second person, posted, then paid.
 *   Posting      Dr salaries (by department), Dr employer contributions
 *                Cr salary tax 2170, EOBI 2310, SESSI 2320, provident fund 2330, gratuity 2370, staff advances 1130, salaries payable 2300
 *   Pay          Dr salaries payable / Cr bank
 *   Pass on      Dr the deduction or contribution / Cr bank, with the challan number
 * Journals carry department totals only: names and individual pay stay inside payroll.
 */
import { and, asc, desc, eq, gt, inArray, isNull, lt, sql } from "drizzle-orm";
import { accounts, bankAccounts, bankStatementLines, departments, employeeAdvances, employeeSalaries, employees, journalLines, payComponents, payrollPayments, payrollRuns, payslipLines, payslips, users, type SlipInputs } from "@/db/schema";
import type { Tx } from "@/db/client";
import type { Ctx } from "../core/context";
import { assert, translateDbError } from "../core/errors";
import { audit } from "../core/audit";
import { notifyDeclined } from "../notifications";
import { isDate } from "../core/dates";
import { nextNumber } from "../core/sequences";
import { requirePermission } from "../core/permissions";
import { D, formatMoney, sum, type Decimal } from "../money";
import { fiscalYearForDate, openPeriodForDate } from "../gl/periods";
import { postSystemJournal, reverseJournalTx, type JournalLineInput } from "../gl/journals";
import { contributions, earned, employedDays, monthDays, monthLast, monthStart, nextMonth, salaryIn, salaryTax, taxYearOf } from "./calc";
import { PAY, amount, isMonth, ratesFor } from "./people";

export const PAYMENT_KINDS = { salary: "Net salaries", tax: "Salary tax", eobi: "EOBI", sessi: "SESSI", pf: "Provident fund" } as const;
export type PaymentKind = keyof typeof PAYMENT_KINDS;
const LIABILITY: Record<PaymentKind, string> = { salary: PAY.payable, tax: PAY.tax, eobi: PAY.eobi, sessi: PAY.sessi, pf: PAY.pf };
export const monthName = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
const live = ["draft", "pending_approval", "posted"];

async function load(tx: Tx, ctx: Ctx, id: number) {
  const [r] = await tx.select().from(payrollRuns).where(and(eq(payrollRuns.id, id), eq(payrollRuns.companyId, ctx.companyId))).for("update");
  assert(r, "Payroll not found."); return r;
}
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Everything one calculation needs, read once per run. */
async function material(tx: Tx, ctx: Ctx, month: string) {
  const rates = await ratesFor(tx, ctx.companyId, month), accs = await tx.select().from(accounts).where(eq(accounts.companyId, ctx.companyId));
  const people = (await tx.select().from(employees).where(eq(employees.companyId, ctx.companyId)).orderBy(asc(employees.code))).filter((e) => employedDays(e, month) > 0);
  const salaries = people.length ? await tx.select().from(employeeSalaries).where(inArray(employeeSalaries.employeeId, people.map((e) => e.id))) : [];
  const comps = new Map((await tx.select().from(payComponents).where(eq(payComponents.companyId, ctx.companyId))).map((c) => [c.id, c]));
  // Pay and tax already posted in this tax year.
  const first = `${taxYearOf(month) - 1}-07`, before = await tx.select({ e: payslips.employeeId, taxable: sql<string>`sum(${payslips.taxable})`, tax: sql<string>`sum(${payslips.incomeTax})` }).from(payslips).innerJoin(payrollRuns, eq(payrollRuns.id, payslips.runId))
    .where(and(eq(payrollRuns.companyId, ctx.companyId), eq(payrollRuns.status, "posted"), sql`${payrollRuns.month} >= ${first}`, lt(payrollRuns.month, month))).groupBy(payslips.employeeId);
  const acc = (code: string) => { const a = accs.find((x) => x.code === code); assert(a, `Account ${code} is missing from the chart of accounts.`); return a.id; };
  return { month, rates, people, salaries, comps, before: new Map(before.map((b) => [b.e, b])), acc };
}
type Material = Awaited<ReturnType<typeof material>>;
type SlipChoice = { unpaidDays: string; inputs: SlipInputs; taxManual: string | null; taxReason: string | null };
type Line = Omit<typeof payslipLines.$inferInsert, "slipId" | "lineNo">;

function calculate(m: Material, e: typeof employees.$inferSelect, c: SlipChoice) {
  const { month, rates, comps, acc } = m, mine = m.salaries.filter((s) => s.employeeId === e.id);
  assert(salaryIn(mine, month), `${e.name} has no salary for ${monthName(month)}. Enter it on the employee's page.`);
  assert(!e.eobi || rates.eobiWage, "Enter the current wage for EOBI before running payroll (Payroll, Tax and contribution rates).");
  assert(!e.sessi || rates.sessiLimit, "Enter the current SESSI wage limit before running payroll (Payroll, Tax and contribution rates).");
  const got = earned(e, mine, comps, month, c.unpaidDays, c.inputs.items), calc = salaryTax(e, mine, comps, month, got.taxable, m.before.get(e.id) ?? { taxable: 0, tax: 0 }, rates.slabs), k = contributions(e, rates, month, got.basic, got.gross);
  const tax = c.taxManual ?? calc.tax, lines: Line[] = got.lines.map((l) => ({ kind: "earning", code: l.componentId ? "item" : "basic", label: l.name, amount: l.amount.toFixed(2), accountId: l.accountId ?? acc(PAY.salary), componentId: l.componentId }));
  const take = (code: string, label: string, v: Decimal | string, accountId: number, x: Partial<Line> = {}) => { if (!D(v).isZero()) lines.push({ kind: "deduction", code, label, amount: D(v).toFixed(2), accountId, ...x }); };
  const add = (code: string, label: string, v: Decimal, cost: string, owed: string) => { if (!v.isZero()) lines.push({ kind: "employer", code, label, amount: v.toFixed(2), accountId: acc(cost), liabilityId: acc(owed) }); };
  take("tax", "Income tax", tax, acc(PAY.tax)); take("eobi", "EOBI", k.eobiEmployee, acc(PAY.eobi)); take("pf", "Provident fund", k.pfEmployee, acc(PAY.pf));
  for (const i of [...(salaryIn(mine, month)?.items ?? []), ...c.inputs.items]) { const x = comps.get(i.componentId); if (x?.kind === "deduction") take("item", x.name, i.amount, x.accountId, { componentId: x.id }); }
  for (const a of c.inputs.advances) take("advance", "Advance recovered", a.amount, acc(PAY.advances), { advanceId: a.advanceId });
  add("eobi", "EOBI, company", k.eobiEmployer, PAY.eobiCost, PAY.eobi); add("sessi", "SESSI", k.sessi, PAY.sessiCost, PAY.sessi); add("pf", "Provident fund, company", k.pfEmployer, PAY.pfCost, PAY.pf); add("gratuity", "Gratuity set aside", k.gratuity, PAY.pfCost, PAY.gratuity);
  const of = (kind: string) => sum(lines.filter((l) => l.kind === kind).map((l) => l.amount)), off = of("deduction");
  return { lines, slip: { employeeId: e.id, departmentId: e.departmentId, locationId: e.locationId, monthDays: monthDays(month), employedDays: employedDays(e, month), unpaidDays: c.unpaidDays, inputs: c.inputs, taxManual: c.taxManual, taxReason: c.taxReason,
    gross: got.gross.toFixed(2), taxable: got.taxable.toFixed(2), incomeTax: D(tax).toFixed(2), deductions: off.toFixed(2), net: got.gross.minus(off).toFixed(2), employerCost: of("employer").toFixed(2), calc } };
}

async function store(tx: Tx, runId: number, r: ReturnType<typeof calculate>) {
  const [s] = await tx.insert(payslips).values({ ...r.slip, runId }).onConflictDoUpdate({ target: [payslips.runId, payslips.employeeId], set: r.slip }).returning({ id: payslips.id });
  await tx.delete(payslipLines).where(eq(payslipLines.slipId, s.id));
  if (r.lines.length) await tx.insert(payslipLines).values(r.lines.map((l, i) => ({ ...l, slipId: s.id, lineNo: i + 1 })));
}

/** Work every payslip out again, keeping what was typed on each. New employees are added and people no longer employed dropped. */
async function recalculate(tx: Tx, ctx: Ctx, run: typeof payrollRuns.$inferSelect) {
  const m = await material(tx, ctx, run.month), old = await tx.select().from(payslips).where(eq(payslips.runId, run.id)); assert(m.people.length, `Nobody was employed in ${monthName(run.month)}. Add employees first.`);
  for (const o of old) if (!m.people.some((e) => e.id === o.employeeId)) await tx.delete(payslips).where(eq(payslips.id, o.id));
  for (const e of m.people) {
    const o = old.find((x) => x.employeeId === e.id), days = employedDays(e, run.month);
    await store(tx, run.id, calculate(m, e, o ? { unpaidDays: D(o.unpaidDays).gt(days) ? String(days) : o.unpaidDays, inputs: o.inputs, taxManual: o.taxManual, taxReason: o.taxReason } : { unpaidDays: "0", inputs: { items: [], advances: [] }, taxManual: null, taxReason: null }));
  }
}

export async function createRun(ctx: Ctx, i: { month: string; journalDate?: string | null }) {
  requirePermission(ctx, "payroll.manage"); assert(isMonth(i.month), "Choose the month."); const at = i.journalDate || monthLast(i.month);
  assert(isDate(at) && at >= monthStart(i.month), "The posting date cannot be before the month starts.");
  try {
    return await ctx.db.transaction(async (tx) => {
      const runs = await tx.select().from(payrollRuns).where(and(eq(payrollRuns.companyId, ctx.companyId), inArray(payrollRuns.status, live))).orderBy(desc(payrollRuns.month)), last = runs[0];
      assert(!runs.some((r) => r.month === i.month), `Payroll for ${monthName(i.month)} already exists.`);
      // Each month's tax depends on the months before it, so months are done in order.
      const open = runs.find((r) => r.status !== "posted"); assert(!open, `Finish or withdraw the payroll for ${open && monthName(open.month)} first.`);
      assert(!last || i.month === nextMonth(last.month), last && i.month < last.month ? `Payroll for ${monthName(last.month)} is already posted. An earlier month can no longer be added.` : `Payroll goes month by month. Next is ${last && monthName(nextMonth(last.month))}.`);
      await openPeriodForDate(tx, ctx.companyId, at);
      const fy = await fiscalYearForDate(tx, ctx.companyId, at), number = await nextNumber(tx, ctx.companyId, "payroll_run", fy.taxYear);
      const [r] = await tx.insert(payrollRuns).values({ companyId: ctx.companyId, number, month: i.month, journalDate: at, createdBy: ctx.userId }).returning();
      await recalculate(tx, ctx, r); await audit(tx, ctx, { entity: "payroll_run", entityId: r.id, action: "create", newValues: { number, month: i.month } });
      return r.id;
    });
  } catch (e) { translateDbError(e); }
}

export async function refreshRun(ctx: Ctx, id: number) {
  requirePermission(ctx, "payroll.manage");
  try { return await ctx.db.transaction(async (tx) => { const r = await load(tx, ctx, id); assert(r.status === "draft", "Only a draft payroll can be recalculated."); await recalculate(tx, ctx, r); }); } catch (e) { translateDbError(e); }
}

/** One month's changes for one person: unpaid days, one-off items, advances to recover, and a tax figure entered by hand. */
export async function saveSlip(ctx: Ctx, slipId: number, i: { unpaidDays?: string | null; items: { componentId: number; amount: string }[]; advances: { advanceId: number; amount: string }[]; taxManual?: string | null; taxReason?: string | null }) {
  requirePermission(ctx, "payroll.manage");
  try {
    return await ctx.db.transaction(async (tx) => {
      const [old] = await tx.select().from(payslips).where(eq(payslips.id, slipId)); assert(old, "Payslip not found.");
      const run = await load(tx, ctx, old.runId); assert(run.status === "draft", "This payroll is no longer a draft.");
      const m = await material(tx, ctx, run.month), e = m.people.find((x) => x.id === old.employeeId); assert(e, "Not employed in this month any more. Recalculate the payroll.");
      const unpaid = i.unpaidDays?.trim() || "0"; assert(/^\d{1,2}(\.\d{1,2})?$/.test(unpaid) && D(unpaid).lte(employedDays(e, run.month)), `Unpaid days must be from 0 to ${employedDays(e, run.month)}.`);
      const items = i.items.filter((x) => x.componentId || x.amount?.trim()).map((x) => { const c = m.comps.get(x.componentId); assert(c?.isActive, "Choose a pay item for each line."); return { componentId: c.id, amount: amount(x.amount, c.name, { positive: true }) }; });
      const advances: SlipInputs["advances"] = [];
      for (const a of i.advances.filter((x) => D(amount(x.amount, "Advance")).gt(0))) {
        const [v] = await tx.select().from(employeeAdvances).where(and(eq(employeeAdvances.id, a.advanceId), eq(employeeAdvances.companyId, ctx.companyId))); assert(v && sameName(v.employee, e.name), "That advance was not given to this employee.");
        assert(D(a.amount.replace(/,/g, "")).lte(D(v.amount).minus(v.settled)), `Only Rs ${formatMoney(D(v.amount).minus(v.settled))} is left on ${v.number}.`); advances.push({ advanceId: v.id, amount: amount(a.amount, v.number) });
      }
      const taxManual = i.taxManual?.trim() ? amount(i.taxManual, "Income tax") : null; assert(!taxManual || i.taxReason?.trim(), "Say why the tax is entered by hand.");
      const next = { unpaidDays: unpaid, inputs: { items, advances }, taxManual, taxReason: taxManual ? i.taxReason!.trim() : null }, r = calculate(m, e, next); await store(tx, run.id, r);
      const show = (x: typeof next | typeof old, net: string) => ({ name: `${e.name}, ${run.month}`, unpaidDays: D(x.unpaidDays).toString(), oneOff: x.inputs.items.map((y) => `${m.comps.get(y.componentId)?.name} ${y.amount}`).join(", "), advances: x.inputs.advances.map((y) => y.amount).join(", "), taxByHand: x.taxManual, netPay: net });
      await audit(tx, ctx, { entity: "payroll_run", entityId: run.id, action: "update", oldValues: show(old, old.net), newValues: show(next, r.slip.net), reason: next.taxReason });
    });
  } catch (e) { translateDbError(e); }
}

const liveAt = (at: string) => sql`${payrollRuns.journalId} is not null and ${payrollRuns.journalDate} <= ${at} and (${payrollRuns.reversedOn} is null or ${payrollRuns.reversedOn} > ${at})`;
/** Gratuity set aside for each person less what has been paid, from payroll already posted. */
export async function gratuityHeld(tx: Tx, companyId: number, at = "9999-12-31") {
  const [g] = await tx.select({ id: accounts.id }).from(accounts).where(and(eq(accounts.companyId, companyId), eq(accounts.code, PAY.gratuity)));
  const rows = await tx.select({ e: payslips.employeeId, v: sql<string>`sum(case when ${payslipLines.kind} = 'employer' and ${payslipLines.code} = 'gratuity' then ${payslipLines.amount} when ${payslipLines.kind} = 'earning' and ${payslipLines.accountId} = ${g?.id ?? 0} then -${payslipLines.amount} else 0 end)` })
    .from(payslipLines).innerJoin(payslips, eq(payslips.id, payslipLines.slipId)).innerJoin(payrollRuns, eq(payrollRuns.id, payslips.runId)).where(and(eq(payrollRuns.companyId, companyId), liveAt(at))).groupBy(payslips.employeeId);
  const people = await tx.select({ id: employees.id, opening: employees.openingGratuity }).from(employees).where(eq(employees.companyId, companyId));
  return new Map(people.map((p) => [p.id, D(p.opening).plus(rows.find((r) => r.e === p.id)?.v ?? 0)]));
}

async function check(tx: Tx, ctx: Ctx, runId: number) {
  const slips = await tx.select({ s: payslips, name: employees.name }).from(payslips).innerJoin(employees, eq(employees.id, payslips.employeeId)).where(eq(payslips.runId, runId));
  const lines = await tx.select().from(payslipLines).where(inArray(payslipLines.slipId, slips.map((x) => x.s.id))), held = await gratuityHeld(tx, ctx.companyId), [g] = await tx.select().from(accounts).where(and(eq(accounts.companyId, ctx.companyId), eq(accounts.code, PAY.gratuity)));
  assert(slips.length, "There are no payslips on this payroll.");
  for (const { s, name } of slips) {
    assert(D(s.net).gte(0), `${name}'s deductions are more than their pay by Rs ${formatMoney(D(s.net).abs())}. Take less this month.`);
    const own = lines.filter((l) => l.slipId === s.id), paid = sum(own.filter((l) => l.kind === "earning" && l.accountId === g?.id).map((l) => l.amount)), room = (held.get(s.employeeId) ?? D(0)).plus(sum(own.filter((l) => l.kind === "employer" && l.code === "gratuity").map((l) => l.amount)));
    assert(paid.isZero() || paid.lte(room), `Only Rs ${formatMoney(room)} of gratuity has been set aside for ${name}. Pay the rest with a pay item charged to an expense account.`);
  }
  return { slips, lines };
}

export async function submitRun(ctx: Ctx, id: number) {
  requirePermission(ctx, "payroll.manage");
  try {
    return await ctx.db.transaction(async (tx) => {
      const r = await load(tx, ctx, id); assert(r.status === "draft", "Only a draft payroll can be sent for approval.");
      await recalculate(tx, ctx, r); await check(tx, ctx, id); await tx.update(payrollRuns).set({ status: "pending_approval", submittedBy: ctx.userId, note: null }).where(eq(payrollRuns.id, id));
      await audit(tx, ctx, { entity: "payroll_run", entityId: id, action: "submit", newValues: { number: r.number } });
    });
  } catch (e) { translateDbError(e); }
}

export async function decideRun(ctx: Ctx, id: number, approve: boolean, note?: string) {
  requirePermission(ctx, "payroll.approve");
  try {
    return await ctx.db.transaction(async (tx) => {
      const r = await load(tx, ctx, id); assert(r.status === "pending_approval", "This payroll is not waiting for approval."); assert(![r.createdBy, r.submittedBy].includes(ctx.userId), "You prepared this payroll, so someone else must approve it.");
      if (!approve) {
        assert(note?.trim(), "Say what needs to change."); await tx.update(payrollRuns).set({ status: "draft", note: note!.trim() }).where(eq(payrollRuns.id, id));
      } else {
        const { slips, lines } = await check(tx, ctx, id), where = new Map(slips.map(({ s }) => [s.id, s]));
        // Advances may have been used on an expense claim since the payslip was prepared.
        for (const l of lines.filter((x) => x.advanceId)) {
          const [a] = await tx.select().from(employeeAdvances).where(eq(employeeAdvances.id, l.advanceId!)).for("update"), settled = D(a.settled).plus(l.amount);
          assert(settled.lte(a.amount), `Advance ${a.number} no longer has Rs ${formatMoney(l.amount)} left. Send the payroll back to correct it.`); await tx.update(employeeAdvances).set({ settled: settled.toFixed(2) }).where(eq(employeeAdvances.id, a.id));
        }
        const total = new Map<string, { line: JournalLineInput; amount: Decimal }>(), put = (side: "debit" | "credit", accountId: number, description: string, v: string, dept?: { departmentId: number | null; locationId: number | null }) => {
          const k = [side, accountId, description, dept?.departmentId, dept?.locationId].join("|"), x = total.get(k); if (x) x.amount = x.amount.plus(v); else total.set(k, { line: { accountId, description, ...dept }, amount: D(v) });
        };
        for (const l of lines) {
          const s = where.get(l.slipId)!, dept = { departmentId: s.departmentId, locationId: s.locationId };
          if (l.kind === "deduction") put("credit", l.accountId, l.label, l.amount); else put("debit", l.accountId, l.label, l.amount, dept);
          if (l.kind === "employer") put("credit", l.liabilityId!, l.label, l.amount);
        }
        const j = await postSystemJournal(tx, ctx, { journalDate: r.journalDate, source: "payroll", description: `Salaries for ${monthName(r.month)}`, sourceDocType: "payroll_run", sourceDocId: id, sourceDocNo: r.number,
          lines: [...[...total].map(([k, x]) => ({ ...x.line, [k.startsWith("debit") ? "debit" : "credit"]: x.amount.toFixed(2) })), { accountCode: PAY.payable, credit: sum(slips.map(({ s }) => s.net)).toFixed(2), description: "Net salaries" }] });
        await tx.update(payrollRuns).set({ status: "posted", journalId: j.id, approvedBy: ctx.userId, approvedAt: new Date(), note: null }).where(eq(payrollRuns.id, id));
      }
      await audit(tx, ctx, { entity: "payroll_run", entityId: id, action: approve ? "approve" : "reject", newValues: { number: r.number }, reason: note });
      if (!approve) await notifyDeclined(tx, ctx, { to: r.submittedBy ?? r.createdBy, what: `Payroll ${r.number}`, reason: note, href: `/pay/runs/${id}` });
    });
  } catch (e) { translateDbError(e); }
}

export async function cancelRun(ctx: Ctx, id: number, reason: string) {
  requirePermission(ctx, "payroll.manage"); assert(reason?.trim(), "Say why it is being withdrawn.");
  return ctx.db.transaction(async (tx) => {
    const r = await load(tx, ctx, id); assert(["draft", "pending_approval"].includes(r.status), "Only a payroll that is not posted can be withdrawn.");
    await tx.update(payrollRuns).set({ status: "cancelled", note: reason.trim() }).where(eq(payrollRuns.id, id)); await audit(tx, ctx, { entity: "payroll_run", entityId: id, action: "cancel", newValues: { number: r.number }, reason });
  });
}

export async function reverseRun(ctx: Ctx, id: number, date: string, reason: string) {
  requirePermission(ctx, "payroll.approve"); assert(reason?.trim(), "Say why it is being reversed."); assert(isDate(date), "Enter the date.");
  try {
    return await ctx.db.transaction(async (tx) => {
      const r = await load(tx, ctx, id); assert(r.status === "posted" && r.journalId, "Only a posted payroll can be reversed.");
      const later = await tx.select().from(payrollRuns).where(and(eq(payrollRuns.companyId, ctx.companyId), inArray(payrollRuns.status, live), gt(payrollRuns.month, r.month))); assert(!later.length, `${later[0] && monthName(later[0].month)} was worked out from this month. Reverse or withdraw it first.`);
      const paid = await tx.select().from(payrollPayments).where(and(eq(payrollPayments.runId, id), isNull(payrollPayments.cancelledOn))); assert(!paid.length, "Money has been paid for this payroll. Cancel those payments first.");
      await reverseJournalTx(tx, ctx, r.journalId, date, reason);
      const lines = await tx.select({ l: payslipLines }).from(payslipLines).innerJoin(payslips, eq(payslips.id, payslipLines.slipId)).where(eq(payslips.runId, id));
      for (const { l } of lines) if (l.advanceId) await tx.update(employeeAdvances).set({ settled: sql`${employeeAdvances.settled} - ${l.amount}` }).where(eq(employeeAdvances.id, l.advanceId));
      await tx.update(payrollRuns).set({ status: "reversed", reversedOn: date, note: reason.trim() }).where(eq(payrollRuns.id, id)); await audit(tx, ctx, { entity: "payroll_run", entityId: id, action: "reverse", newValues: { number: r.number }, reason });
    });
  } catch (e) { translateDbError(e); }
}

/** What a posted run owes for each kind of payment, and what is still to pay. */
function owed(slips: { s: typeof payslips.$inferSelect }[], lines: (typeof payslipLines.$inferSelect)[], payments: (typeof payrollPayments.$inferSelect)[]) {
  return (Object.keys(PAYMENT_KINDS) as PaymentKind[]).map((kind) => {
    const total = kind === "salary" ? sum(slips.map(({ s }) => s.net)) : sum(lines.filter((l) => l.code === kind && l.kind !== "earning").map((l) => l.amount)), paid = sum(payments.filter((p) => p.kind === kind && !p.cancelledOn).map((p) => p.amount));
    return { kind, label: PAYMENT_KINDS[kind], total: total.toFixed(2), left: total.minus(paid).toFixed(2) };
  });
}

export async function payRun(ctx: Ctx, id: number, i: { kind: string; date: string; bankAccountId: number; reference?: string | null; slipIds?: number[] }) {
  requirePermission(ctx, "payroll.manage"); assert(i.kind in PAYMENT_KINDS, "Choose what is being paid."); assert(isDate(i.date), "Enter the payment date."); const kind = i.kind as PaymentKind;
  assert(kind === "salary" || i.reference?.trim(), "Enter the challan or deposit number.");
  try {
    return await ctx.db.transaction(async (tx) => {
      const r = await load(tx, ctx, id); assert(r.status === "posted", "Only an approved payroll can be paid."); assert(i.date >= monthStart(r.month), "It cannot be paid before the month starts.");
      const [b] = await tx.select().from(bankAccounts).where(and(eq(bankAccounts.id, i.bankAccountId || 0), eq(bankAccounts.companyId, ctx.companyId))); assert(b?.isActive, "Choose the bank account."); assert(b.currency === "PKR", "Salaries are paid from a rupee account.");
      const slips = await tx.select({ s: payslips }).from(payslips).where(eq(payslips.runId, id)), lines = await tx.select().from(payslipLines).where(inArray(payslipLines.slipId, slips.map((x) => x.s.id))), done = await tx.select().from(payrollPayments).where(eq(payrollPayments.runId, id));
      const due = slips.filter(({ s }) => !s.paymentId && D(s.net).gt(0)), chosen = kind === "salary" ? due.filter(({ s }) => !i.slipIds || i.slipIds.includes(s.id)) : [];
      const v = kind === "salary" ? sum(chosen.map(({ s }) => s.net)) : D(owed(slips, lines, done).find((o) => o.kind === kind)!.left); assert(v.gt(0), kind === "salary" ? "Choose at least one person who has not been paid." : "Nothing is left to pay.");
      const [p] = await tx.insert(payrollPayments).values({ companyId: ctx.companyId, runId: id, kind, payDate: i.date, bankAccountId: b.id, amount: v.toFixed(2), reference: i.reference?.trim() || null, createdBy: ctx.userId }).returning();
      const j = await postSystemJournal(tx, ctx, { journalDate: i.date, source: "payroll", description: `${PAYMENT_KINDS[kind]} for ${monthName(r.month)}${p.reference ? `, ${p.reference}` : ""}`, sourceDocType: "payroll_run", sourceDocId: id, sourceDocNo: r.number,
        lines: [{ accountCode: LIABILITY[kind], debit: v.toFixed(2), description: PAYMENT_KINDS[kind] }, { accountId: b.glAccountId, credit: v.toFixed(2), description: `${r.number} ${PAYMENT_KINDS[kind]}` }] });
      await tx.update(payrollPayments).set({ journalId: j.id }).where(eq(payrollPayments.id, p.id)); if (chosen.length) await tx.update(payslips).set({ paymentId: p.id }).where(inArray(payslips.id, chosen.map(({ s }) => s.id)));
      await audit(tx, ctx, { entity: "payroll_run", entityId: id, action: "pay", newValues: { number: r.number, name: PAYMENT_KINDS[kind], amount: v.toFixed(2), reference: p.reference, journal: j.number } });
      return p.id;
    });
  } catch (e) { translateDbError(e); }
}

export async function cancelPayrollPayment(ctx: Ctx, paymentId: number, date: string, reason: string) {
  requirePermission(ctx, "payroll.approve"); assert(reason?.trim(), "Say why the payment is being cancelled."); assert(isDate(date), "Enter the date.");
  try {
    return await ctx.db.transaction(async (tx) => {
      const [p] = await tx.select().from(payrollPayments).where(and(eq(payrollPayments.id, paymentId), eq(payrollPayments.companyId, ctx.companyId))).for("update"); assert(p?.journalId && !p.cancelledOn, "That payment is already cancelled."); await load(tx, ctx, p.runId);
      const matched = await tx.select({ id: bankStatementLines.id }).from(bankStatementLines).innerJoin(journalLines, eq(journalLines.id, bankStatementLines.journalLineId)).where(eq(journalLines.journalId, p.journalId)); assert(!matched.length, "This payment is matched to a bank statement. Undo the match first.");
      await reverseJournalTx(tx, ctx, p.journalId, date, reason); await tx.update(payslips).set({ paymentId: null }).where(eq(payslips.paymentId, p.id)); await tx.update(payrollPayments).set({ cancelledOn: date }).where(eq(payrollPayments.id, p.id));
      await audit(tx, ctx, { entity: "payroll_run", entityId: p.runId, action: "cancel_payment", newValues: { name: PAYMENT_KINDS[p.kind as PaymentKind], amount: p.amount }, reason });
    });
  } catch (e) { translateDbError(e); }
}

// ───────────── Reading ─────────────
export async function listRuns(ctx: Ctx) {
  const rows = await ctx.db.select({ r: payrollRuns, by: users.name, people: sql<number>`(select count(*)::int from payslips p where p.run_id = ${payrollRuns.id})`, gross: sql<string>`(select coalesce(sum(p.gross), 0) from payslips p where p.run_id = ${payrollRuns.id})`, net: sql<string>`(select coalesce(sum(p.net), 0) from payslips p where p.run_id = ${payrollRuns.id})`,
    unpaid: sql<string>`(select coalesce(sum(p.net), 0) from payslips p where p.run_id = ${payrollRuns.id} and p.payment_id is null)` }).from(payrollRuns).innerJoin(users, eq(users.id, payrollRuns.createdBy)).where(eq(payrollRuns.companyId, ctx.companyId)).orderBy(desc(payrollRuns.month), desc(payrollRuns.id));
  return rows;
}

export async function getRun(ctx: Ctx, id: number) {
  const [r] = await ctx.db.select({ r: payrollRuns, by: users.name }).from(payrollRuns).innerJoin(users, eq(users.id, payrollRuns.createdBy)).where(and(eq(payrollRuns.id, id), eq(payrollRuns.companyId, ctx.companyId))); if (!r) return null;
  const slips = await ctx.db.select({ s: payslips, e: employees, department: departments.name }).from(payslips).innerJoin(employees, eq(employees.id, payslips.employeeId)).leftJoin(departments, eq(departments.id, payslips.departmentId)).where(eq(payslips.runId, id)).orderBy(asc(employees.code));
  const lines = slips.length ? await ctx.db.select().from(payslipLines).where(inArray(payslipLines.slipId, slips.map((x) => x.s.id))).orderBy(asc(payslipLines.lineNo)) : [];
  const payments = await ctx.db.select({ p: payrollPayments, bank: bankAccounts.name, by: users.name }).from(payrollPayments).innerJoin(bankAccounts, eq(bankAccounts.id, payrollPayments.bankAccountId)).innerJoin(users, eq(users.id, payrollPayments.createdBy)).where(eq(payrollPayments.runId, id)).orderBy(asc(payrollPayments.id));
  const approver = r.r.approvedBy ? (await ctx.db.select({ n: users.name }).from(users).where(eq(users.id, r.r.approvedBy)))[0]?.n : null;
  // Last month's net pay, so whoever approves can see at once who changed.
  const [prev] = await ctx.db.select().from(payrollRuns).where(and(eq(payrollRuns.companyId, ctx.companyId), eq(payrollRuns.status, "posted"), lt(payrollRuns.month, r.r.month))).orderBy(desc(payrollRuns.month)).limit(1);
  const before = new Map(prev ? (await ctx.db.select({ e: payslips.employeeId, net: payslips.net }).from(payslips).where(eq(payslips.runId, prev.id))).map((x) => [x.e, x.net]) : []);
  return { ...r, approver, slips: slips.map((x) => ({ ...x, before: prev ? before.get(x.e.id) ?? null : undefined })), lines, payments, owed: owed(slips, lines, payments.map((p) => p.p)), previous: prev?.month ?? null };
}

export async function getSlip(ctx: Ctx, runId: number, slipId: number) {
  const g = await getRun(ctx, runId), s = g?.slips.find((x) => x.s.id === slipId); if (!g || !s) return null;
  const advances = (await ctx.db.select().from(employeeAdvances).where(eq(employeeAdvances.companyId, ctx.companyId))).filter((a) => sameName(a.employee, s.e.name) && (D(a.amount).gt(a.settled) || s.s.inputs.advances.some((x) => x.advanceId === a.id)));
  return { run: g.r, slip: s, lines: g.lines.filter((l) => l.slipId === slipId), advances };
}

/** Pay, tax and contributions of each person for a tax year (July to June), from posted payroll. */
export async function yearReport(ctx: Ctx, taxYear: number) {
  const rows = await ctx.db.select({ s: payslips, e: employees, department: departments.name, month: payrollRuns.month }).from(payslips).innerJoin(payrollRuns, eq(payrollRuns.id, payslips.runId)).innerJoin(employees, eq(employees.id, payslips.employeeId)).leftJoin(departments, eq(departments.id, payslips.departmentId))
    .where(and(eq(payrollRuns.companyId, ctx.companyId), eq(payrollRuns.status, "posted"), sql`${payrollRuns.month} between ${`${taxYear - 1}-07`} and ${`${taxYear}-06`}`)).orderBy(asc(employees.code));
  const lines = rows.length ? await ctx.db.select().from(payslipLines).where(inArray(payslipLines.slipId, rows.map((r) => r.s.id))) : [], held = await gratuityHeld(ctx.db, ctx.companyId);
  const people = [...new Map(rows.map((r) => [r.e.id, r.e])).values()].map((e) => {
    const own = rows.filter((r) => r.e.id === e.id), ids = new Set(own.map((r) => r.s.id)), of = (code: string) => sum(lines.filter((l) => ids.has(l.slipId) && l.code === code && l.kind !== "earning").map((l) => l.amount)).toFixed(2), t = (k: "gross" | "taxable" | "incomeTax" | "net" | "employerCost") => sum(own.map((r) => r.s[k])).toFixed(2);
    return { e, months: own.length, gross: t("gross"), taxable: t("taxable"), tax: t("incomeTax"), eobi: of("eobi"), sessi: of("sessi"), pf: of("pf"), net: t("net"), cost: D(t("gross")).plus(t("employerCost")).toFixed(2), gratuity: (held.get(e.id) ?? D(0)).toFixed(2) };
  });
  const months = [...new Set(rows.map((r) => r.month))].sort(), departmentsCost = [...new Set(rows.map((r) => r.department ?? "No department"))].sort().map((d) => ({ department: d, byMonth: months.map((m) => sum(rows.filter((r) => (r.department ?? "No department") === d && r.month === m).flatMap((r) => [r.s.gross, r.s.employerCost])).toFixed(2)) }));
  return { people, months, departments: departmentsCost };
}

/** What payroll says is owed at a date, for the reconciliations. Null when payroll is not in use yet. */
export async function payrollOwed(ctx: Ctx, at: string) {
  const runs = await ctx.db.select({ id: payrollRuns.id }).from(payrollRuns).where(and(eq(payrollRuns.companyId, ctx.companyId), liveAt(at)));
  const ids = runs.map((r) => r.id), slips = await ctx.db.select({ s: payslips }).from(payslips).where(inArray(payslips.runId, ids)), lines = await ctx.db.select().from(payslipLines).where(inArray(payslipLines.slipId, slips.map((x) => x.s.id)));
  const paid = (await ctx.db.select().from(payrollPayments).where(eq(payrollPayments.companyId, ctx.companyId))).filter((p) => p.payDate <= at).map((p) => ({ ...p, cancelledOn: p.cancelledOn && p.cancelledOn <= at ? p.cancelledOn : null }));
  if (!runs.length && !paid.length) return null;
  return { kinds: owed(slips, lines, paid).map((o) => ({ ...o, account: LIABILITY[o.kind] })), gratuity: sum([...(await gratuityHeld(ctx.db, ctx.companyId, at)).values()]).toFixed(2) };
}
