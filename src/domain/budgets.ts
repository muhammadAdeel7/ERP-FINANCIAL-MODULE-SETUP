/**
 * Budgets: yearly plans by account, department and month, with versions, scenarios, approval by a second
 * person, freeze, transfers between lines, and comparison with actual spending and open purchase orders.
 */
import { and, asc, desc, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import { accounts, budgetLines, budgets, departments, fiscalYears, journalLines, journals, periods, purchaseOrderLines, purchaseOrders, users } from "@/db/schema";
import type { Tx } from "@/db/client";
import type { Ctx } from "./core/context";
import { assert, translateDbError } from "./core/errors";
import { audit } from "./core/audit";
import { notifyDeclined } from "./notifications";
import { requirePermission } from "./core/permissions";
import { D, round2, sum, type Decimal } from "./money";
import { postedFilter } from "./gl/journals";

export type Control = "none" | "warn" | "block";
export const CONTROL_LABEL: Record<Control, string> = { none: "Report only", warn: "Warn in Alerts", block: "Refuse postings over budget" };
export const SCENARIOS = { base: "Base", best: "Best case", worst: "Worst case" } as const;
const PL = ["revenue", "cost_of_sales", "operating_expense", "other", "income_tax"];

async function load(tx: Tx, ctx: Ctx, id: number) {
  const [b] = await tx.select().from(budgets).where(and(eq(budgets.id, id), eq(budgets.companyId, ctx.companyId)));
  assert(b, "Budget not found.");
  return b;
}
const editable = (b: typeof budgets.$inferSelect) => assert(b.status === "draft", "Only a draft budget can be edited. Make a revision instead.");
const yearPeriods = (tx: Tx, fyId: number) => tx.select().from(periods).where(eq(periods.fiscalYearId, fyId)).orderBy(asc(periods.startDate));

export async function createBudget(ctx: Ctx, input: { fiscalYearId: number; name: string; scenario: string; control: Control; copyFrom?: string | null; increasePct?: string | null }) {
  requirePermission(ctx, "budget.manage");
  assert(input.name?.trim(), "Give the budget a name.");
  assert(input.scenario in SCENARIOS, "Choose a scenario.");
  assert(input.control in CONTROL_LABEL, "Choose what happens when spending passes the budget.");
  const up = D(1).plus(D(input.increasePct || 0).div(100));
  assert(up.gt(0), "The change cannot be -100% or lower.");
  try {
    return await ctx.db.transaction(async (tx) => {
      const [fy] = await tx.select().from(fiscalYears).where(and(eq(fiscalYears.id, input.fiscalYearId), eq(fiscalYears.companyId, ctx.companyId)));
      assert(fy, "Choose the fiscal year.");
      const [last] = await tx.select({ v: sql<number>`coalesce(max(${budgets.version}), 0)::int` }).from(budgets).where(and(eq(budgets.companyId, ctx.companyId), eq(budgets.fiscalYearId, fy.id), eq(budgets.scenario, input.scenario)));
      const [b] = await tx.insert(budgets).values({ companyId: ctx.companyId, fiscalYearId: fy.id, name: input.name.trim(), scenario: input.scenario, control: input.control, version: last.v + 1, createdBy: ctx.userId }).returning();
      const to = await yearPeriods(tx, fy.id);
      let rows: (typeof budgetLines.$inferInsert)[] = [];
      if (input.copyFrom === "actuals") {
        // Average monthly actuals of the year so far, repeated for every month.
        const [act, months] = [await actuals(tx, ctx, fy.startDate, fy.endDate), await tx.selectDistinct({ p: journals.periodId }).from(journals).where(and(eq(journals.companyId, ctx.companyId), postedFilter(), gte(journals.journalDate, fy.startDate), lte(journals.journalDate, fy.endDate)))];
        const totals = new Map<string, { accountId: number; departmentId: number | null; amt: Decimal }>();
        for (const a of act) { const k = `${a.accountId}:${a.departmentId}`, c = totals.get(k); totals.set(k, { accountId: a.accountId, departmentId: a.departmentId, amt: (c?.amt ?? D(0)).plus(a.amount) }); }
        rows = [...totals.values()].flatMap((t) => to.map((p) => ({ budgetId: b.id, accountId: t.accountId, departmentId: t.departmentId, periodId: p.id, amount: round2(t.amt.div(Math.max(months.length, 1)).times(up)).toFixed(2) })));
      } else if (input.copyFrom) {
        const src = await load(tx, ctx, Number(input.copyFrom)), from = await yearPeriods(tx, src.fiscalYearId);
        const idx = new Map(from.map((p, i) => [p.id, i]));
        rows = (await tx.select().from(budgetLines).where(eq(budgetLines.budgetId, src.id))).map((l) => ({ budgetId: b.id, accountId: l.accountId, departmentId: l.departmentId, periodId: to[idx.get(l.periodId)!].id, amount: round2(D(l.amount).times(up)).toFixed(2) }));
      }
      rows = rows.filter((r) => !D(r.amount).isZero());
      if (rows.length) await tx.insert(budgetLines).values(rows);
      await audit(tx, ctx, { entity: "budget", entityId: b.id, action: "create", newValues: { ...b, lines: rows.length } });
      return b.id;
    });
  } catch (e) { translateDbError(e); }
}

/** Set one account's year (for one department): twelve monthly amounts, or one yearly figure spread evenly. */
export async function setBudgetRow(ctx: Ctx, budgetId: number, input: { accountId: number; departmentId?: number | null; annual?: string | null; months?: (string | null)[] }) {
  requirePermission(ctx, "budget.manage");
  return ctx.db.transaction(async (tx) => {
    const b = await load(tx, ctx, budgetId); editable(b);
    const [a] = await tx.select().from(accounts).where(and(eq(accounts.id, input.accountId || 0), eq(accounts.companyId, ctx.companyId)));
    assert(a && PL.includes(a.class), "Choose a revenue or expense account.");
    const ps = await yearPeriods(tx, b.fiscalYearId);
    let amounts: Decimal[];
    if (input.annual) {
      const each = round2(D(input.annual).div(ps.length));
      amounts = ps.map((_, i) => (i === ps.length - 1 ? D(input.annual).minus(each.times(ps.length - 1)) : each));
    } else amounts = ps.map((_, i) => round2(input.months?.[i] || 0));
    const dept = input.departmentId ?? null;
    await tx.delete(budgetLines).where(and(eq(budgetLines.budgetId, b.id), eq(budgetLines.accountId, a.id), dept == null ? isNull(budgetLines.departmentId) : eq(budgetLines.departmentId, dept)));
    const rows = ps.map((p, i) => ({ budgetId: b.id, accountId: a.id, departmentId: dept, periodId: p.id, amount: amounts[i].toFixed(2) })).filter((r) => !D(r.amount).isZero());
    if (rows.length) await tx.insert(budgetLines).values(rows);
    await audit(tx, ctx, { entity: "budget", entityId: b.id, action: "update", newValues: { name: b.name, account: a.code, departmentId: dept, amount: sum(amounts).toFixed(2) } });
  });
}

/** Paste or upload: account code, department code (may be blank), then one yearly amount or twelve monthly amounts. */
export async function importBudget(ctx: Ctx, budgetId: number, text: string) {
  requirePermission(ctx, "budget.manage");
  const rows = text.split(/\r?\n/).map((l) => l.split(/[,\t;]/).map((c) => c.trim().replace(/^"|"$/g, ""))).filter((r) => r.some(Boolean));
  const body = rows.filter((r) => /^\d+$/.test(r[0]));
  assert(body.length, "No rows found. Each row needs an account code first, for example: 6100,FIN,1200000");
  const accs = await ctx.db.select().from(accounts).where(eq(accounts.companyId, ctx.companyId)), depts = await ctx.db.select().from(departments).where(eq(departments.companyId, ctx.companyId));
  const parsed = body.map((r, i) => {
    const a = accs.find((x) => x.code === r[0]); assert(a, `Row ${i + 1}: account ${r[0]} does not exist.`);
    const d = r[1] ? depts.find((x) => x.code.toLowerCase() === r[1].toLowerCase()) : null; assert(!r[1] || d, `Row ${i + 1}: department ${r[1]} does not exist.`);
    const nums = r.slice(2).filter((x) => x !== "");
    assert(nums.length === 1 || nums.length === 12, `Row ${i + 1}: give one yearly amount or 12 monthly amounts (found ${nums.length}).`);
    assert(nums.every((n) => /^-?\d+(\.\d+)?$/.test(n)), `Row ${i + 1}: amounts must be plain numbers, without commas.`);
    return { accountId: a.id, departmentId: d?.id ?? null, ...(nums.length === 1 ? { annual: nums[0] } : { months: nums }) };
  });
  for (const p of parsed) await setBudgetRow(ctx, budgetId, p);
  return parsed.length;
}

export async function submitBudget(ctx: Ctx, id: number) {
  requirePermission(ctx, "budget.manage");
  return ctx.db.transaction(async (tx) => {
    const b = await load(tx, ctx, id); assert(b.status === "draft", "This budget was already submitted.");
    const [l] = await tx.select({ id: budgetLines.id }).from(budgetLines).where(eq(budgetLines.budgetId, id)).limit(1);
    assert(l, "Add at least one line before submitting.");
    await tx.update(budgets).set({ status: "submitted" }).where(eq(budgets.id, id));
    await audit(tx, ctx, { entity: "budget", entityId: id, action: "submit", newValues: { name: b.name } });
  });
}

/** Approving a version retires the one it replaces, so only one version per scenario is ever in force. */
export async function decideBudget(ctx: Ctx, id: number, approve: boolean, note?: string) {
  requirePermission(ctx, "budget.approve");
  return ctx.db.transaction(async (tx) => {
    const b = await load(tx, ctx, id);
    assert(b.status === "submitted", "Only a submitted budget can be decided.");
    assert(b.createdBy !== ctx.userId, "You prepared this budget, so someone else must decide it.");
    if (approve) {
      await tx.update(budgets).set({ status: "superseded" }).where(and(eq(budgets.companyId, ctx.companyId), eq(budgets.fiscalYearId, b.fiscalYearId), eq(budgets.scenario, b.scenario), eq(budgets.status, "approved")));
      await tx.update(budgets).set({ status: "approved", approvedBy: ctx.userId, approvedAt: new Date() }).where(eq(budgets.id, id));
    } else {
      assert(note?.trim(), "Say what needs to change.");
      await tx.update(budgets).set({ status: "draft" }).where(eq(budgets.id, id));
    }
    await audit(tx, ctx, { entity: "budget", entityId: id, action: approve ? "approve" : "reject", newValues: { name: b.name }, reason: note });
    if (!approve) await notifyDeclined(tx, ctx, { to: b.createdBy, what: `Budget ${b.name}`, reason: note, href: `/gl/budgets/${id}` });
  });
}

export async function setBudgetFrozen(ctx: Ctx, id: number, frozen: boolean) {
  requirePermission(ctx, "budget.approve");
  return ctx.db.transaction(async (tx) => {
    const b = await load(tx, ctx, id); assert(b.status === "approved", "Only an approved budget can be frozen.");
    await tx.update(budgets).set({ isFrozen: frozen }).where(eq(budgets.id, id));
    await audit(tx, ctx, { entity: "budget", entityId: id, action: "update", oldValues: { isFrozen: b.isFrozen }, newValues: { isFrozen: frozen } });
  });
}
export async function setBudgetControl(ctx: Ctx, id: number, control: Control) {
  requirePermission(ctx, "budget.approve");
  assert(control in CONTROL_LABEL, "Choose a control.");
  return ctx.db.transaction(async (tx) => {
    const b = await load(tx, ctx, id);
    await tx.update(budgets).set({ control }).where(eq(budgets.id, id));
    await audit(tx, ctx, { entity: "budget", entityId: id, action: "update", oldValues: { control: b.control }, newValues: { control } });
  });
}

/** Move budget between lines of an approved, unfrozen budget. The yearly total does not change. */
export async function transferBudget(ctx: Ctx, id: number, input: { periodId: number; fromAccountId: number; fromDepartmentId?: number | null; toAccountId: number; toDepartmentId?: number | null; amount: string; reason: string }) {
  requirePermission(ctx, "budget.approve");
  assert(input.reason?.trim(), "Give a reason for the transfer.");
  const amt = round2(input.amount || 0); assert(amt.gt(0), "Enter an amount above zero.");
  return ctx.db.transaction(async (tx) => {
    const b = await load(tx, ctx, id);
    assert(b.status === "approved", "Transfers are for an approved budget; edit the draft directly.");
    assert(!b.isFrozen, "This budget is frozen.");
    const line = async (accountId: number, dept: number | null) => (await tx.select().from(budgetLines).where(and(eq(budgetLines.budgetId, id), eq(budgetLines.accountId, accountId || 0), eq(budgetLines.periodId, input.periodId || 0),
      dept == null ? isNull(budgetLines.departmentId) : eq(budgetLines.departmentId, dept))))[0];
    const from = await line(input.fromAccountId, input.fromDepartmentId ?? null), to = await line(input.toAccountId, input.toDepartmentId ?? null);
    assert(from && D(from.amount).gte(amt), `Only Rs ${from?.amount ?? "0.00"} is budgeted there for that month.`);
    assert(from.id !== to?.id, "Choose two different lines.");
    const [target] = await tx.select().from(accounts).where(and(eq(accounts.id, input.toAccountId || 0), eq(accounts.companyId, ctx.companyId)));
    assert(target && PL.includes(target.class), "Choose the account to move budget to.");
    await tx.update(budgetLines).set({ amount: D(from.amount).minus(amt).toFixed(2) }).where(eq(budgetLines.id, from.id));
    if (to) await tx.update(budgetLines).set({ amount: D(to.amount).plus(amt).toFixed(2) }).where(eq(budgetLines.id, to.id));
    else await tx.insert(budgetLines).values({ budgetId: id, accountId: input.toAccountId, departmentId: input.toDepartmentId ?? null, periodId: input.periodId, amount: amt.toFixed(2) });
    await audit(tx, ctx, { entity: "budget", entityId: id, action: "transfer", newValues: { ...input, name: b.name }, reason: input.reason });
  });
}

export async function deleteBudget(ctx: Ctx, id: number) {
  requirePermission(ctx, "budget.manage");
  return ctx.db.transaction(async (tx) => {
    const b = await load(tx, ctx, id); editable(b);
    await tx.delete(budgets).where(eq(budgets.id, id));
    await audit(tx, ctx, { entity: "budget", entityId: id, action: "discard", oldValues: b });
  });
}

/** Actuals per account, department and period; expenses and revenue both positive in their normal direction. */
async function actuals(tx: Tx, ctx: Ctx, from: string, to: string) {
  const rows = await tx.select({ accountId: accounts.id, cls: accounts.class, departmentId: journalLines.departmentId, periodId: journals.periodId, net: sql<string>`sum(${journalLines.debit} - ${journalLines.credit})` })
    .from(journalLines).innerJoin(journals, eq(journals.id, journalLines.journalId)).innerJoin(accounts, eq(accounts.id, journalLines.accountId))
    .where(and(eq(journals.companyId, ctx.companyId), postedFilter(), sql`${journals.source} <> 'close'`, inArray(accounts.class, PL as never[]), gte(journals.journalDate, from), lte(journals.journalDate, to)))
    .groupBy(accounts.id, accounts.class, journalLines.departmentId, journals.periodId);
  return rows.map((r) => ({ ...r, amount: r.cls === "revenue" ? D(r.net).neg() : D(r.net) }));
}

export async function listBudgets(ctx: Ctx) {
  const rows = await ctx.db.select({ b: budgets, fy: fiscalYears.code, by: users.name }).from(budgets).innerJoin(fiscalYears, eq(fiscalYears.id, budgets.fiscalYearId)).innerJoin(users, eq(users.id, budgets.createdBy))
    .where(eq(budgets.companyId, ctx.companyId)).orderBy(desc(fiscalYears.startDate), asc(budgets.scenario), desc(budgets.version));
  const tot = await ctx.db.select({ id: budgetLines.budgetId, cls: accounts.class, t: sql<string>`sum(${budgetLines.amount})` }).from(budgetLines).innerJoin(budgets, eq(budgets.id, budgetLines.budgetId)).innerJoin(accounts, eq(accounts.id, budgetLines.accountId))
    .where(eq(budgets.companyId, ctx.companyId)).groupBy(budgetLines.budgetId, accounts.class);
  return rows.map((r) => {
    const mine = tot.filter((t) => t.id === r.b.id);
    return { ...r, revenue: sum(mine.filter((t) => t.cls === "revenue").map((t) => t.t)).toFixed(2), cost: sum(mine.filter((t) => t.cls === "cost_of_sales" || t.cls === "operating_expense").map((t) => t.t)).toFixed(2) };
  });
}

/** Budget against actual, to a month: per account and department, with open purchase orders and a full-year forecast. */
export async function budgetReport(ctx: Ctx, id: number, throughPeriodId?: number) {
  const b = await load(ctx.db, ctx, id);
  const [fy] = await ctx.db.select().from(fiscalYears).where(eq(fiscalYears.id, b.fiscalYearId));
  const ps = await yearPeriods(ctx.db, fy.id);
  const now = new Date().toISOString().slice(0, 10);
  const through = ps.find((p) => p.id === throughPeriodId) ?? ps.find((p) => p.startDate <= now && p.endDate >= now) ?? ps[ps.length - 1];
  const elapsed = ps.filter((p) => p.startDate <= through.startDate), inRange = new Set(elapsed.map((p) => p.id));
  const [lines, act, accs, depts, open] = [
    await ctx.db.select().from(budgetLines).where(eq(budgetLines.budgetId, id)), await actuals(ctx.db, ctx, fy.startDate, through.endDate),
    await ctx.db.select().from(accounts).where(eq(accounts.companyId, ctx.companyId)), await ctx.db.select().from(departments).where(eq(departments.companyId, ctx.companyId)),
    await ctx.db.select({ accountId: purchaseOrderLines.accountId, departmentId: purchaseOrders.departmentId, v: sql<string>`sum(round((${purchaseOrderLines.quantity} - ${purchaseOrderLines.receivedQty}) * ${purchaseOrderLines.unitPrice}, 2))` })
      .from(purchaseOrderLines).innerJoin(purchaseOrders, eq(purchaseOrders.id, purchaseOrderLines.poId))
      .where(and(eq(purchaseOrders.companyId, ctx.companyId), eq(purchaseOrders.status, "approved"), gte(purchaseOrders.orderDate, fy.startDate), lte(purchaseOrders.orderDate, fy.endDate))).groupBy(purchaseOrderLines.accountId, purchaseOrders.departmentId),
  ];
  // An account budgeted without departments is compared with its spending across all departments.
  const byDept = new Set(lines.filter((l) => l.departmentId != null).map((l) => l.accountId)), budgeted = new Set(lines.map((l) => l.accountId));
  const key = (acc: number, dept: number | null) => `${acc}:${byDept.has(acc) || !budgeted.has(acc) ? dept ?? "" : ""}`;
  const map = new Map<string, { accountId: number; departmentId: number | null; months: Decimal[]; budget: Decimal; year: Decimal; actual: Decimal; committed: Decimal }>();
  const at = (acc: number, dept: number | null) => {
    const k = key(acc, dept);
    if (!map.has(k)) map.set(k, { accountId: acc, departmentId: k.endsWith(":") ? null : dept, months: ps.map(() => D(0)), budget: D(0), year: D(0), actual: D(0), committed: D(0) });
    return map.get(k)!;
  };
  for (const l of lines) { const r = at(l.accountId, l.departmentId), i = ps.findIndex((p) => p.id === l.periodId); r.months[i] = r.months[i].plus(l.amount); r.year = r.year.plus(l.amount); if (inRange.has(l.periodId)) r.budget = r.budget.plus(l.amount); }
  for (const a of act) at(a.accountId, a.departmentId).actual = at(a.accountId, a.departmentId).actual.plus(a.amount);
  for (const o of open) at(o.accountId, o.departmentId).committed = at(o.accountId, o.departmentId).committed.plus(o.v);
  const rows = [...map.values()].map((r) => {
    const a = accs.find((x) => x.id === r.accountId)!, d = depts.find((x) => x.id === r.departmentId);
    // Favourable is always positive: more revenue, or less cost, than planned.
    const variance = a.class === "revenue" ? r.actual.minus(r.budget) : r.budget.minus(r.actual).minus(r.committed);
    return {
      accountId: a.id, code: a.code, name: a.name, cls: a.class, departmentId: r.departmentId, department: d?.name ?? "", months: r.months.map((m) => m.toFixed(2)),
      budget: r.budget.toFixed(2), year: r.year.toFixed(2), actual: r.actual.toFixed(2), committed: r.committed.toFixed(2), variance: variance.toFixed(2),
      pct: r.budget.isZero() ? null : variance.div(r.budget.abs()).times(100).toFixed(1), over: a.class !== "revenue" && variance.lt(0) && !r.year.isZero(),
      forecast: r.actual.plus(r.year.minus(r.budget)).toFixed(2), unbudgeted: r.year.isZero(),
    };
  }).filter((r) => !D(r.year).isZero() || !D(r.actual).isZero() || !D(r.committed).isZero()).sort((x, y) => x.code.localeCompare(y.code) || x.department.localeCompare(y.department));
  const t = (cls: string[], f: "budget" | "year" | "actual" | "committed" | "variance" | "forecast") => sum(rows.filter((r) => cls.includes(r.cls)).map((r) => r[f])).toFixed(2);
  const total = (cls: string[]) => ({ budget: t(cls, "budget"), year: t(cls, "year"), actual: t(cls, "actual"), committed: t(cls, "committed"), variance: t(cls, "variance"), forecast: t(cls, "forecast") });
  return { budget: b, fy, periods: ps, through, rows, revenue: total(["revenue"]), cost: total(["cost_of_sales", "operating_expense"]) };
}

/** Lines of the approved base budget that are over, for Alerts. */
export async function overBudget(ctx: Ctx, asOf: string) {
  const [b] = await ctx.db.select({ id: budgets.id, control: budgets.control }).from(budgets).innerJoin(fiscalYears, eq(fiscalYears.id, budgets.fiscalYearId))
    .where(and(eq(budgets.companyId, ctx.companyId), eq(budgets.status, "approved"), eq(budgets.scenario, "base"), lte(fiscalYears.startDate, asOf), gte(fiscalYears.endDate, asOf)));
  if (!b || b.control === "none") return [];
  const r = await budgetReport(ctx, b.id);
  return r.rows.filter((x) => x.over && ["cost_of_sales", "operating_expense"].includes(x.cls)).map((x) => ({ ...x, budgetId: b.id }));
}
