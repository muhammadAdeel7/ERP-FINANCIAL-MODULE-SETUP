/** Cost accounting: sharing costs between departments, cost and profit centre results, break-even and profit by customer or project. */
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { accounts, allocationRules, allocationRuns, departments, journalLines, journals, parties, periods, projects } from "@/db/schema";
import type { Ctx } from "./core/context";
import { assert } from "./core/errors";
import { audit } from "./core/audit";
import { requirePermission } from "./core/permissions";
import { isDate } from "./core/dates";
import { inTx, within } from "./core/tx";
import { D, round2, sum, type Decimal } from "./money";
import { postSystemJournal, postedFilter, reverseJournalTx } from "./gl/journals";
import { incomeStatement, trialBalance } from "./reports";
import { signed } from "./inv/stock";

const PL = ["revenue", "cost_of_sales", "operating_expense", "other", "income_tax"];

// ───────────── Allocations ─────────────
export async function saveAllocation(ctx: Ctx, i: { name: string; sourceDepartmentId: number; accountFrom: string; accountTo: string; basis: string; driver?: string | null; targets: { departmentId: number; value: string }[] }) {
  requirePermission(ctx, "cost.manage"); assert(i.name?.trim(), "Name the rule."); assert(["percent", "driver", "revenue"].includes(i.basis), "Choose what the cost is shared on.");
  assert(/^\d{4}$/.test(i.accountFrom) && /^\d{4}$/.test(i.accountTo) && i.accountFrom <= i.accountTo, "Enter the first and last account code of the costs to share.");
  const ts = i.targets.filter((t) => t.departmentId); assert(ts.length, "Choose at least one department to share the cost with."); assert(new Set(ts.map((t) => t.departmentId)).size === ts.length, "Each department can be listed once."); assert(!ts.some((t) => t.departmentId === i.sourceDepartmentId), "The department giving the cost cannot also receive it.");
  if (i.basis !== "revenue") assert(ts.every((t) => D(t.value || 0).gt(0)), i.basis === "percent" ? "Enter a percentage for each department." : "Enter the number of units for each department."); if (i.basis === "percent") assert(sum(ts.map((t) => t.value)).lte(100), "The percentages total more than 100."); if (i.basis === "driver") assert(i.driver?.trim(), "Name the driver, for example headcount or floor area.");
  return inTx(ctx, async (tx) => {
    const ids = [i.sourceDepartmentId, ...ts.map((t) => t.departmentId)], found = await tx.select().from(departments).where(and(eq(departments.companyId, ctx.companyId), inArray(departments.id, ids))); assert(found.length === ids.length, "Department not found.");
    const v = { name: i.name.trim(), sourceDepartmentId: i.sourceDepartmentId, accountFrom: i.accountFrom, accountTo: i.accountTo, basis: i.basis, driver: i.driver?.trim() || null, targets: ts.map((t) => ({ departmentId: t.departmentId, value: D(t.value || 0).toString() })) };
    const [r] = await tx.insert(allocationRules).values({ ...v, companyId: ctx.companyId, createdBy: ctx.userId }).returning(); await audit(tx, ctx, { entity: "allocation", entityId: r.id, action: "create", newValues: v }); return r.id;
  });
}
export async function removeAllocation(ctx: Ctx, id: number) {
  requirePermission(ctx, "cost.manage"); await inTx(ctx, async (tx) => { const [r] = await tx.update(allocationRules).set({ isActive: false, name: sql`${allocationRules.name} || ' (removed ' || ${allocationRules.id} || ')'` }).where(and(eq(allocationRules.id, id), eq(allocationRules.companyId, ctx.companyId), eq(allocationRules.isActive, true))).returning(); assert(r, "Rule not found."); await audit(tx, ctx, { entity: "allocation", entityId: id, action: "delete", oldValues: { name: r.name } }); });
}

async function work(ctx: Ctx, ruleId: number, periodId: number) {
  const [rule] = await ctx.db.select().from(allocationRules).where(and(eq(allocationRules.id, ruleId), eq(allocationRules.companyId, ctx.companyId), eq(allocationRules.isActive, true))); assert(rule, "Rule not found.");
  const [p] = await ctx.db.select().from(periods).where(and(eq(periods.id, periodId), eq(periods.companyId, ctx.companyId))); assert(p, "Period not found.");
  const costs = (await trialBalance(ctx, p.startDate, p.endDate, { departmentId: rule.sourceDepartmentId, beforeClosing: true })).lines.filter((l) => PL.includes(l.class) && l.code >= rule.accountFrom && l.code <= rule.accountTo).map((l) => ({ id: l.id, code: l.code, name: l.name, amount: D(l.periodDr).minus(l.periodCr) })).filter((l) => !l.amount.isZero());
  const weights = rule.basis === "revenue" ? await Promise.all(rule.targets.map(async (t) => ({ departmentId: t.departmentId, value: D((await incomeStatement(ctx, p.startDate, p.endDate, { departmentId: t.departmentId })).revenue.total) }))) : rule.targets.map((t) => ({ departmentId: t.departmentId, value: D(t.value) }));
  const whole = rule.basis === "percent" ? D(100) : sum(weights.map((w) => w.value)), given = sum(weights.map((w) => w.value)); assert(whole.gt(0), "None of the receiving departments had sales in this month, so there is nothing to share on.");
  const parts = costs.map((c) => { const out = round2(c.amount.times(given).div(whole)); let left = out; return { ...c, out, shares: weights.map((w, i) => { const v = i === weights.length - 1 ? left : round2(out.times(w.value).div(given)); left = left.minus(v); return { departmentId: w.departmentId, amount: v }; }) }; });
  return { rule, p, parts, total: sum(parts.map((x) => x.out)) };
}
export async function previewAllocation(ctx: Ctx, ruleId: number, periodId: number) { const w = await work(ctx, ruleId, periodId); return { ...w, total: w.total.toFixed(2), parts: w.parts.map((x) => ({ ...x, amount: x.amount.toFixed(2), out: x.out.toFixed(2), shares: x.shares.map((s) => ({ ...s, amount: s.amount.toFixed(2) })) })) }; }

/** Move the month's costs: the same account is credited in the giving department and debited in the receiving ones. */
export async function runAllocation(ctx: Ctx, ruleId: number, periodId: number) {
  requirePermission(ctx, "cost.manage");
  return inTx(ctx, async (tx) => {
    const w = await work(within(ctx, tx), ruleId, periodId); assert(!(await tx.select().from(allocationRuns).where(and(eq(allocationRuns.ruleId, ruleId), eq(allocationRuns.periodId, periodId), isNull(allocationRuns.reversedOn)))).length, `${w.rule.name} has already been run for ${w.p.name}.`); assert(w.parts.length && !w.total.isZero(), `There are no costs to share for ${w.p.name}.`);
    const text = `${w.rule.name}, ${w.p.name}`, j = await postSystemJournal(tx, ctx, { journalDate: w.p.endDate, source: "alloc", description: `Cost allocation: ${text}`, sourceDocType: "allocation", sourceDocId: ruleId, sourceDocNo: `ALLOC ${w.p.code}`,
      lines: w.parts.flatMap((x) => [signed(x.id, x.out.neg(), { departmentId: w.rule.sourceDepartmentId, description: text }), ...x.shares.map((s) => signed(x.id, s.amount, { departmentId: s.departmentId, description: text }))]) });
    const [r] = await tx.insert(allocationRuns).values({ companyId: ctx.companyId, ruleId, periodId, amount: w.total.toFixed(2), journalId: j.id, createdBy: ctx.userId }).returning(); await audit(tx, ctx, { entity: "allocation", entityId: ruleId, action: "post", newValues: { name: text, amount: w.total.toFixed(2) } }); return r.id;
  });
}
export async function reverseAllocation(ctx: Ctx, runId: number, reason: string) {
  requirePermission(ctx, "cost.manage"); assert(reason?.trim(), "Give a reason.");
  await inTx(ctx, async (tx) => {
    const [x] = await tx.select({ r: allocationRuns, p: periods }).from(allocationRuns).innerJoin(periods, eq(periods.id, allocationRuns.periodId)).where(and(eq(allocationRuns.id, runId), eq(allocationRuns.companyId, ctx.companyId))); assert(x && !x.r.reversedOn, "This allocation cannot be reversed.");
    await reverseJournalTx(tx, ctx, x.r.journalId, x.p.endDate, reason); await tx.update(allocationRuns).set({ reversedOn: x.p.endDate }).where(eq(allocationRuns.id, runId)); await audit(tx, ctx, { entity: "allocation", entityId: x.r.ruleId, action: "reverse", newValues: { name: x.p.name }, reason });
  });
}
export async function listAllocations(ctx: Ctx) {
  const rules = await ctx.db.select().from(allocationRules).where(and(eq(allocationRules.companyId, ctx.companyId), eq(allocationRules.isActive, true))).orderBy(asc(allocationRules.id));
  const runs = await ctx.db.select({ r: allocationRuns, rule: allocationRules.name, period: periods.name, journal: journals.number }).from(allocationRuns).innerJoin(allocationRules, eq(allocationRules.id, allocationRuns.ruleId)).innerJoin(periods, eq(periods.id, allocationRuns.periodId)).innerJoin(journals, eq(journals.id, allocationRuns.journalId)).where(eq(allocationRuns.companyId, ctx.companyId)).orderBy(desc(allocationRuns.id)).limit(60);
  return { rules, runs };
}

// ───────────── Cost and profit centres ─────────────
export async function saveCentre(ctx: Ctx, id: number, i: { kind: string; parentId?: number | null }) {
  requirePermission(ctx, "cost.manage"); assert(i.kind === "cost" || i.kind === "profit", "Choose cost centre or profit centre.");
  await inTx(ctx, async (tx) => {
    const all = await tx.select().from(departments).where(eq(departments.companyId, ctx.companyId)), me = all.find((d) => d.id === id); assert(me, "Department not found."); if (i.parentId) assert(all.some((d) => d.id === i.parentId), "Parent not found.");
    for (let up = i.parentId ?? null, n = 0; up && n < 50; up = all.find((d) => d.id === up)?.parentId ?? null, n++) assert(up !== id, "A department cannot sit below itself.");
    await tx.update(departments).set({ kind: i.kind, parentId: i.parentId ?? null }).where(eq(departments.id, id)); await audit(tx, ctx, { entity: "department", entityId: id, action: "update", oldValues: { kind: me.kind, parentId: me.parentId }, newValues: { name: me.name, kind: i.kind, parentId: i.parentId ?? null } });
  });
}
/** Results of every centre, with everything below it added in. */
export async function centreReport(ctx: Ctx, from: string, to: string) {
  const all = await ctx.db.select().from(departments).where(eq(departments.companyId, ctx.companyId)).orderBy(asc(departments.code));
  const own = new Map<number, { income: Decimal; cost: Decimal }>(); for (const d of all) { const s = await incomeStatement(ctx, from, to, { departmentId: d.id }); own.set(d.id, { income: D(s.revenue.total), cost: D(s.revenue.total).minus(s.profitBeforeTax) }); }
  type Row = { d: (typeof all)[number]; depth: number; ownCost: string; income: string; cost: string; result: string }; const out: Row[] = [];
  const add = (d: (typeof all)[number], depth: number): { income: Decimal; cost: Decimal } => { const at = out.length; out.push({} as Row); let { income, cost } = own.get(d.id)!; for (const c of all.filter((x) => x.parentId === d.id)) { const t = add(c, depth + 1); income = income.plus(t.income); cost = cost.plus(t.cost); } out[at] = { d, depth, ownCost: own.get(d.id)!.cost.toFixed(2), income: income.toFixed(2), cost: cost.toFixed(2), result: income.minus(cost).toFixed(2) }; return { income, cost }; };
  for (const d of all.filter((x) => !x.parentId || !all.some((p) => p.id === x.parentId))) add(d, 0);
  const whole = await incomeStatement(ctx, from, to); return { rows: out, company: { income: whole.revenue.total, cost: D(whole.revenue.total).minus(whole.profitBeforeTax).toFixed(2), result: whole.profitBeforeTax } };
}

// ───────────── Contribution and break-even ─────────────
export async function setBehaviour(ctx: Ctx, accountId: number, behaviour: string | null) {
  requirePermission(ctx, "cost.manage"); assert(behaviour === null || behaviour === "variable" || behaviour === "fixed", "Choose variable or fixed.");
  await inTx(ctx, async (tx) => { const [a] = await tx.update(accounts).set({ costBehaviour: behaviour }).where(and(eq(accounts.id, accountId), eq(accounts.companyId, ctx.companyId))).returning(); assert(a, "Account not found."); await audit(tx, ctx, { entity: "account", entityId: accountId, action: "update", newValues: { name: `${a.code} ${a.name}`, costBehaviour: behaviour } }); });
}
export async function breakEven(ctx: Ctx, from: string, to: string, departmentId?: number | null) {
  assert(isDate(from) && isDate(to), "Choose the dates."); const tb = (await trialBalance(ctx, from, to, { beforeClosing: true, departmentId })).lines, set = new Map((await ctx.db.select({ id: accounts.id, b: accounts.costBehaviour }).from(accounts).where(eq(accounts.companyId, ctx.companyId))).map((a) => [a.id, a.b]));
  const costs = tb.filter((l) => ["cost_of_sales", "operating_expense"].includes(l.class)).map((l) => ({ id: l.id, code: l.code, name: l.name, amount: D(l.periodDr).minus(l.periodCr).toFixed(2), behaviour: (set.get(l.id) ?? (l.class === "cost_of_sales" ? "variable" : "fixed")) as "variable" | "fixed" })).filter((l) => !D(l.amount).isZero());
  const sales = sum(tb.filter((l) => l.class === "revenue").map((l) => D(l.periodCr).minus(l.periodDr))), variable = sum(costs.filter((c) => c.behaviour === "variable").map((c) => c.amount)), fixed = sum(costs.filter((c) => c.behaviour === "fixed").map((c) => c.amount)), contribution = sales.minus(variable), ratio = sales.gt(0) ? contribution.div(sales) : null, point = ratio?.gt(0) ? round2(fixed.div(ratio)) : null;
  return { costs, sales: sales.toFixed(2), variable: variable.toFixed(2), fixed: fixed.toFixed(2), contribution: contribution.toFixed(2), ratio: ratio?.times(100).toFixed(1) ?? null, breakEven: point?.toFixed(2) ?? null, safety: point && sales.gt(0) ? sales.minus(point).div(sales).times(100).toFixed(1) : null, profit: contribution.minus(fixed).toFixed(2) };
}

/** Sales, cost of sales and other tagged costs by customer or project, straight from the ledger. */
export async function profitBy(ctx: Ctx, by: "customer" | "project", from: string, to: string) {
  const col = by === "customer" ? journalLines.partyId : journalLines.projectId, name = by === "customer" ? parties.legalName : projects.name;
  const amt = (cls: string) => sql<string>`coalesce(sum(case when ${accounts.class} = ${cls} then ${journalLines.credit} - ${journalLines.debit} end), 0)`;
  const q = ctx.db.select({ id: col, name, sales: amt("revenue"), cos: amt("cost_of_sales"), opex: amt("operating_expense") }).from(journalLines).innerJoin(journals, eq(journals.id, journalLines.journalId)).innerJoin(accounts, eq(accounts.id, journalLines.accountId)).leftJoin(parties, eq(parties.id, journalLines.partyId)).leftJoin(projects, eq(projects.id, journalLines.projectId))
    .where(and(eq(journals.companyId, ctx.companyId), postedFilter(), sql`${journals.source} <> 'close'`, sql`${journals.journalDate} between ${from} and ${to}`, sql`${col} is not null`, by === "customer" ? eq(parties.isCustomer, true) : undefined, sql`${accounts.class} in ('revenue', 'cost_of_sales', 'operating_expense')`)).groupBy(col, name);
  return (await q).map((r) => { const profit = D(r.sales).plus(r.cos).plus(r.opex); return { id: r.id!, name: r.name ?? "", sales: D(r.sales).toFixed(2), costOfSales: D(r.cos).neg().toFixed(2), other: D(r.opex).neg().toFixed(2), profit: profit.toFixed(2), margin: D(r.sales).gt(0) ? profit.div(r.sales).times(100).toFixed(1) : null }; }).sort((a, b) => D(b.profit).cmp(a.profit));
}
