/**
 * Budgetary control: how much of the approved budget is left once posted spending and open purchase
 * orders (commitments) are counted. A budget set to "block" refuses any posting that would pass it.
 * Checked year to date, per account and department.
 */
import { and, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import { accounts, budgetLines, budgets, fiscalYears, journalLines, journals, periods, purchaseOrderLines, purchaseOrders } from "@/db/schema";
import type { Tx } from "@/db/client";
import { DomainError } from "../core/errors";
import { D, formatMoney, type Decimal } from "../money";

type Acc = Pick<typeof accounts.$inferSelect, "id" | "code" | "name" | "class">;
export const SPEND_CLASSES = ["cost_of_sales", "operating_expense"];

/** The approved base budget covering a date, if there is one. */
export async function activeBudget(tx: Tx, companyId: number, date: string) {
  const [b] = await tx.select({ b: budgets, fy: fiscalYears }).from(budgets).innerJoin(fiscalYears, eq(fiscalYears.id, budgets.fiscalYearId))
    .where(and(eq(budgets.companyId, companyId), eq(budgets.status, "approved"), eq(budgets.scenario, "base"), lte(fiscalYears.startDate, date), gte(fiscalYears.endDate, date)));
  return b ?? null;
}

/**
 * Year-to-date budget, spending and commitments for one account.
 * If the budget has lines for the department, the check is for that department; otherwise for the account as a whole.
 */
export async function fundsAvailable(tx: Tx, companyId: number, date: string, accountId: number, departmentId: number | null) {
  const active = await activeBudget(tx, companyId, date);
  if (!active) return null;
  const lines = await tx.select({ dept: budgetLines.departmentId, amount: budgetLines.amount, start: periods.startDate }).from(budgetLines)
    .innerJoin(periods, eq(periods.id, budgetLines.periodId)).where(and(eq(budgetLines.budgetId, active.b.id), eq(budgetLines.accountId, accountId)));
  if (!lines.length) return null; // not budgeted: not controlled
  const byDept = lines.some((l) => l.dept != null);
  if (byDept && !lines.some((l) => l.dept === departmentId)) return null;
  const mine = lines.filter((l) => (!byDept || l.dept === departmentId) && l.start <= date);
  const budget = mine.reduce((a, l) => a.plus(l.amount), D(0));
  const deptJ = byDept ? (departmentId == null ? isNull(journalLines.departmentId) : eq(journalLines.departmentId, departmentId)) : undefined;
  const [spent] = await tx.select({ v: sql<string>`coalesce(sum(${journalLines.debit} - ${journalLines.credit}), 0)` }).from(journalLines).innerJoin(journals, eq(journals.id, journalLines.journalId))
    .where(and(eq(journals.companyId, companyId), inArray(journals.status, ["posted", "reversed"]), sql`${journals.source} <> 'close'`, eq(journalLines.accountId, accountId),
      gte(journals.journalDate, active.fy.startDate), lte(journals.journalDate, active.fy.endDate), deptJ));
  const deptP = byDept ? (departmentId == null ? isNull(purchaseOrders.departmentId) : eq(purchaseOrders.departmentId, departmentId)) : undefined;
  const [open] = await tx.select({ v: sql<string>`coalesce(sum(round((${purchaseOrderLines.quantity} - ${purchaseOrderLines.receivedQty}) * ${purchaseOrderLines.unitPrice}, 2)), 0)` })
    .from(purchaseOrderLines).innerJoin(purchaseOrders, eq(purchaseOrders.id, purchaseOrderLines.poId))
    .where(and(eq(purchaseOrders.companyId, companyId), eq(purchaseOrders.status, "approved"), eq(purchaseOrderLines.accountId, accountId),
      gte(purchaseOrders.orderDate, active.fy.startDate), lte(purchaseOrders.orderDate, active.fy.endDate), deptP));
  return { control: active.b.control, budgetName: active.b.name, budget, spent: D(spent.v), committed: D(open.v), available: budget.minus(spent.v).minus(open.v) };
}

/** Refuse a posting that would pass a budget set to "block". Lines are checked before they count as posted. */
export async function assertWithinBudget(tx: Tx, companyId: number, date: string, lines: { acc: Acc; departmentId: number | null; net: Decimal }[]) {
  const spend = lines.filter((l) => SPEND_CLASSES.includes(l.acc.class));
  if (!spend.length) return;
  const active = await activeBudget(tx, companyId, date);
  if (active?.b.control !== "block") return;
  const keys = new Map<string, { acc: Acc; departmentId: number | null; net: Decimal }>();
  for (const l of spend) {
    const k = `${l.acc.id}:${l.departmentId}`, cur = keys.get(k);
    keys.set(k, { ...l, net: cur ? cur.net.plus(l.net) : l.net });
  }
  for (const k of keys.values()) {
    if (k.net.lte(0)) continue;
    const f = await fundsAvailable(tx, companyId, date, k.acc.id, k.departmentId);
    if (f && k.net.gt(f.available)) {
      throw new DomainError(`Over budget: ${k.acc.code} ${k.acc.name} has Rs ${formatMoney(f.available)} left in "${f.budgetName}" to date, and this needs Rs ${formatMoney(k.net)}. ` +
        "Move budget from another line or ask for a revision.", "over_budget");
    }
  }
}
