/**
 * Best, expected and worst case. Each scenario starts from the last twelve full months in the ledger and a few drivers,
 * and gives a monthly profit forecast, cash forecast and closing balance sheet. Nothing is posted.
 */
import { and, asc, eq } from "drizzle-orm";
import { planScenarios, type PlanDrivers } from "@/db/schema";
import type { Ctx } from "./core/context";
import { assert } from "./core/errors";
import { audit } from "./core/audit";
import { requirePermission } from "./core/permissions";
import { addMonths, isDate, monthEnd, plusDays } from "./core/dates";
import { inTx } from "./core/tx";
import { D, round2, sum, type Decimal } from "./money";
import { trialBalance } from "./reports";

const KINDS = ["best", "expected", "worst", "other"];
export async function saveScenario(ctx: Ctx, i: { id?: number | null; name: string; kind: string; startDate: string; months: number; drivers: Partial<PlanDrivers>; note?: string | null }) {
  requirePermission(ctx, "plan.manage"); assert(i.name?.trim(), "Name the scenario."); assert(KINDS.includes(i.kind), "Choose the kind of scenario."); assert(isDate(i.startDate), "Enter the first month."); assert(Number.isInteger(i.months) && i.months >= 1 && i.months <= 36, "Plan between 1 and 36 months.");
  const n = (k: keyof PlanDrivers, lo: number, hi: number, label: string) => { const v = D(i.drivers[k] || 0); assert(v.gte(lo) && v.lte(hi), `${label} must be between ${lo} and ${hi}.`); return i.drivers[k] ? v.toString() : ""; };
  const drivers: PlanDrivers = { revenueGrowth: n("revenueGrowth", -100, 1000, "Sales growth"), costOfSales: n("costOfSales", 0, 500, "Cost of sales"), costGrowth: n("costGrowth", -100, 1000, "Cost growth"), oneOff: n("oneOff", -1e12, 1e12, "The one-off amount"), collectionDays: n("collectionDays", 0, 365, "Collection days"), paymentDays: n("paymentDays", 0, 365, "Payment days"), capex: n("capex", 0, 1e12, "Capital spending") };
  return inTx(ctx, async (tx) => {
    const v = { name: i.name.trim(), kind: i.kind, startDate: `${i.startDate.slice(0, 7)}-01`, months: i.months, drivers, note: i.note?.trim() || null };
    if (i.id) { const [s] = await tx.update(planScenarios).set(v).where(and(eq(planScenarios.id, i.id), eq(planScenarios.companyId, ctx.companyId))).returning(); assert(s, "Scenario not found."); await audit(tx, ctx, { entity: "plan", entityId: s.id, action: "update", newValues: v }); return s.id; }
    const [s] = await tx.insert(planScenarios).values({ ...v, companyId: ctx.companyId, createdBy: ctx.userId }).returning(); await audit(tx, ctx, { entity: "plan", entityId: s.id, action: "create", newValues: v }); return s.id;
  });
}
export async function removeScenario(ctx: Ctx, id: number) { requirePermission(ctx, "plan.manage"); await inTx(ctx, async (tx) => { const [s] = await tx.delete(planScenarios).where(and(eq(planScenarios.id, id), eq(planScenarios.companyId, ctx.companyId))).returning(); assert(s, "Scenario not found."); await audit(tx, ctx, { entity: "plan", entityId: id, action: "delete", oldValues: { name: s.name, drivers: s.drivers } }); }); }
export const listScenarios = (ctx: Ctx) => ctx.db.select().from(planScenarios).where(eq(planScenarios.companyId, ctx.companyId)).orderBy(asc(planScenarios.id));

/** Average month over the twelve months before the plan starts, or as many as have figures. */
async function baseline(ctx: Ctx, start: string) {
  const from = addMonths(start, -12), to = plusDays(start, -1), tb = (await trialBalance(ctx, from, to, { beforeClosing: true, broughtForward: "all" })).lines; let months = 0;
  for (let m = 0; m < 12; m++) { const a = addMonths(from, m); if ((await trialBalance(ctx, a, monthEnd(a), { beforeClosing: true, broughtForward: "all" })).lines.some((l) => l.class === "revenue" && !D(l.periodCr).minus(l.periodDr).isZero())) { months = 12 - m; break; } }
  const of = (f: (l: (typeof tb)[number]) => boolean, sign = 1) => sum(tb.filter(f).map((l) => D(l.periodDr).minus(l.periodCr))).times(sign).div(Math.max(months, 1)), noncash = (l: (typeof tb)[number]) => l.category === "Non-cash charges";
  const revenue = of((l) => l.class === "revenue", -1), cost = of((l) => l.class === "cost_of_sales"), opex = of((l) => l.class === "operating_expense" && !noncash(l)), depreciation = of(noncash), other = of((l) => l.class === "other", -1), before = revenue.minus(cost).minus(opex).minus(depreciation).plus(other), tax = of((l) => l.class === "income_tax");
  const at = (f: (l: (typeof tb)[number]) => boolean) => sum(tb.filter(f).map((l) => l.closing)), fixed = (l: (typeof tb)[number]) => l.code >= "1500" && l.code < "1700";
  const opening = { cash: at((l) => l.category === "Cash and bank"), receivables: at((l) => l.code === "1100"), payables: at((l) => l.code === "2010").neg(), fixed: at(fixed), otherAssets: at((l) => l.class === "asset" && l.category !== "Cash and bank" && l.code !== "1100" && !fixed(l)), otherLiabilities: at((l) => l.class === "liability" && l.code !== "2010").neg() };
  return { from, to, months, revenue, cost, opex, depreciation, other, taxRate: before.gt(0) && tax.gt(0) && tax.lt(before) ? tax.div(before) : D(0), opening };
}

export async function forecast(ctx: Ctx, s: typeof planScenarios.$inferSelect) {
  const b = await baseline(ctx, s.startDate), d = s.drivers, pct = (v: string) => D(v || 0).div(100), costRatio = d.costOfSales ? pct(d.costOfSales) : b.revenue.gt(0) ? b.cost.div(b.revenue) : D(0);
  const cashCost = b.cost.plus(b.opex), dso = d.collectionDays ? D(d.collectionDays) : b.revenue.gt(0) ? b.opening.receivables.div(b.revenue).times(30) : D(0), dpo = d.paymentDays ? D(d.paymentDays) : cashCost.gt(0) ? b.opening.payables.div(cashCost).times(30) : D(0);
  let cash = b.opening.cash, receivables = b.opening.receivables, payables = b.opening.payables, fixed = b.opening.fixed; const grow = (yearly: string, m: number) => D(1).plus(pct(yearly)).pow(D(m).div(12)), capex = round2(D(d.capex || 0).div(s.months)), money = (v: Decimal) => v.toFixed(2);
  const rows = Array.from({ length: s.months }, (_, m) => {
    const revenue = round2(b.revenue.times(grow(d.revenueGrowth, m + 1))), cost = round2(revenue.times(costRatio)), opex = round2(b.opex.times(grow(d.costGrowth, m + 1))), oneOff = m === 0 ? round2(d.oneOff || 0) : D(0), depreciation = round2(b.depreciation), other = round2(b.other);
    const before = revenue.minus(cost).minus(opex).minus(oneOff).minus(depreciation).plus(other), tax = before.gt(0) ? round2(before.times(b.taxRate)) : D(0), profit = before.minus(tax), newReceivables = round2(revenue.times(dso).div(30)), newPayables = round2(cost.plus(opex).times(dpo).div(30));
    const received = revenue.plus(receivables).minus(newReceivables), paid = cost.plus(opex).plus(oneOff).plus(payables).minus(newPayables), net = received.minus(paid).plus(other).minus(tax).minus(capex); cash = cash.plus(net); receivables = newReceivables; payables = newPayables; fixed = fixed.plus(capex).minus(depreciation);
    return { month: addMonths(s.startDate, m).slice(0, 7), revenue: money(revenue), cost: money(cost), opex: money(opex.plus(oneOff)), depreciation: money(depreciation), other: money(other), tax: money(tax), profit: money(profit), received: money(received), paid: money(paid), capex: money(capex), net: money(net), cash: money(cash) };
  });
  const total = (k: keyof (typeof rows)[number]) => sum(rows.map((r) => r[k])), equity = b.opening.cash.plus(b.opening.receivables).plus(b.opening.fixed).plus(b.opening.otherAssets).minus(b.opening.payables).minus(b.opening.otherLiabilities), low = rows.reduce((a, r) => (D(r.cash).lt(a.cash) ? r : a), rows[0]);
  const sheet = ([["Cash and bank", b.opening.cash, cash], ["Customers owe us", b.opening.receivables, receivables], ["Fixed assets", b.opening.fixed, fixed], ["Other assets", b.opening.otherAssets, b.opening.otherAssets], ["We owe suppliers", b.opening.payables.neg(), payables.neg()], ["Other liabilities", b.opening.otherLiabilities.neg(), b.opening.otherLiabilities.neg()], ["Net assets", equity, cash.plus(receivables).plus(fixed).plus(b.opening.otherAssets).minus(payables).minus(b.opening.otherLiabilities)]] as [string, Decimal, Decimal][]).map(([label, o, c]) => ({ label, opening: money(o), closing: money(c) }));
  return { s, rows, basedOn: { from: b.from, to: b.to, months: b.months }, used: { costRatio: costRatio.times(100).toFixed(1), collectionDays: dso.toFixed(0), paymentDays: dpo.toFixed(0), taxRate: b.taxRate.times(100).toFixed(1) }, totals: { revenue: money(total("revenue")), profit: money(total("profit")), net: money(total("net")), cash: rows.at(-1)!.cash }, lowest: { month: low.month, cash: low.cash }, sheet, agrees: D(sheet[6].closing).minus(sheet[6].opening).eq(total("profit")) };
}
export async function compareScenarios(ctx: Ctx) { return Promise.all((await listScenarios(ctx)).map((s) => forecast(ctx, s))); }
export async function getScenario(ctx: Ctx, id: number) { const [s] = await ctx.db.select().from(planScenarios).where(and(eq(planScenarios.id, id), eq(planScenarios.companyId, ctx.companyId))); return s ? forecast(ctx, s) : null; }
