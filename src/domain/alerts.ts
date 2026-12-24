/** Everything that needs someone's attention, worked out from live data each time the page opens. */
import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { apBills, apPayments, auditItems, auditEngagements, budgets, consRuns, hubEvents, recurringInvoices, registerRecords, timesheets, expenseClaims, journals, parties, purchaseOrders, schedules, payrollRuns, stockDocs, withholdingEntries } from "@/db/schema";
import type { Ctx } from "./core/context";
import { D, formatMoney, sum } from "./money";
import { daysBetween, plusDays } from "./core/dates";
import { aging } from "./reports";
import { cashPosition } from "./cm/cash";
import { overBudget } from "./budgets";
import { creditOverview } from "./credit";
import { dueCount } from "./schedules";
import { stockOnHand } from "./inv/reports";
import { currentPeriod } from "./dashboard";
import { payrollOwed } from "./pay/runs";
import { REGISTERS, dueRecords } from "./registers";

export type Alert = { level: "high" | "medium" | "low"; area: string; text: string; href: string };
const rs = (v: Parameters<typeof formatMoney>[0]) => `Rs ${formatMoney(v)}`;

export async function alerts(ctx: Ctx, today: string): Promise<Alert[]> {
  const out: Alert[] = [], add = (level: Alert["level"], area: string, text: string, href: string) => out.push({ level, area, text, href });
  const period = await currentPeriod(ctx, today);

  const credit = await creditOverview(ctx, today);
  for (const r of credit.rows) {
    if (D(r.over90).gt(0)) add("high", "Receivables", `${r.party.legalName} owes ${rs(r.over90)} more than 90 days overdue`, `/ar/collections/${r.party.id}`);
    else if (D(r.overdue).gt(0)) add("medium", "Receivables", `${r.party.legalName} owes ${rs(r.overdue)} past its due date`, `/ar/collections/${r.party.id}`);
    if (r.limitUse != null && r.limitUse >= 90) add(r.limitUse >= 100 ? "high" : "medium", "Credit", `${r.party.legalName} has used ${Math.round(r.limitUse)}% of its credit limit`, `/ar/collections/${r.party.id}`);
  }
  for (const p of credit.brokenPromises) { const c = credit.rows.find((r) => r.party.id === p.partyId); if (c) add("medium", "Receivables", `${c.party.legalName} did not keep the promise to pay ${rs(p.amount)} by ${p.promiseDate}`, `/ar/collections/${p.partyId}`); }

  const ap = await aging(ctx, "ap", today), late = ap.items.filter((i) => i.daysOverdue > 0), soon = ap.items.filter((i) => i.due >= today && i.due <= plusDays(today, 7));
  if (late.length) add("medium", "Payables", `${late.length} supplier bill(s) overdue, ${rs(sum(late.map((i) => i.open)))}`, "/ap/payments/batch");
  if (soon.length) add("low", "Payables", `${soon.length} supplier bill(s) due in the next 7 days, ${rs(sum(soon.map((i) => i.open)))}`, "/ap/payments/batch");
  // Possible duplicates: same supplier, same amount, within 25 days (so a monthly bill is not flagged), different invoice numbers.
  const recent = await ctx.db.select({ id: apBills.id, number: apBills.number, vendorId: apBills.vendorId, total: apBills.total, date: apBills.billDate, name: parties.legalName }).from(apBills).innerJoin(parties, eq(parties.id, apBills.vendorId))
    .where(and(eq(apBills.companyId, ctx.companyId), eq(apBills.docType, "bill"), inArray(apBills.status, ["draft", "posted"]), gte(apBills.billDate, plusDays(today, -60)), lte(apBills.billDate, today))).orderBy(apBills.id);
  for (const [i, b] of recent.entries()) { const a = recent.slice(0, i).find((x) => x.vendorId === b.vendorId && x.total === b.total && Math.abs(daysBetween(x.date, b.date)) <= 25); if (a) add("medium", "Possible duplicate", `${a.number} and ${b.number} from ${b.name} are both for ${rs(b.total)}`, `/ap/bills/${b.id}`); }

  for (const c of await cashPosition(ctx, today)) if (D(c.book).lt(0)) add("high", "Cash", `${c.bank.name} is overdrawn in the ledger: ${rs(c.book)}`, "/cm/position");
  for (const o of await overBudget(ctx, today)) add("high", "Budget", `${o.code} ${o.name}${o.department ? `, ${o.department}` : ""} is ${rs(D(o.variance).abs())} over budget to date`, `/gl/budgets/${o.budgetId}`);

  for (const r of (await stockOnHand(ctx, today)).rows) if (r.low) add("medium", "Stock", `${r.item.name}: ${r.qty} left, time to reorder`, `/items/${r.item.id}`);
  const due = await dueCount(ctx, today); if (due) add("medium", "Schedules", `${due} lease, loan, prepaid or deposit entr${due > 1 ? "ies are" : "y is"} due to post`, "/gl/schedules");
  const maturing = await ctx.db.select().from(schedules).where(and(eq(schedules.companyId, ctx.companyId), eq(schedules.status, "active"), inArray(schedules.kind, ["lease", "deposit", "loan"]), gte(schedules.endDate, today), lte(schedules.endDate, plusDays(today, 60))));
  for (const s of maturing) add("low", "Maturity", `${s.number} ${s.name} ends on ${s.endDate}`, `/gl/schedules/${s.id}`);

  const n = async (q: Promise<{ n: number }[]>) => (await q)[0].n, count = sql<number>`count(*)::int`;
  const waiting: [number, string, string][] = [
    [await n(ctx.db.select({ n: count }).from(journals).where(and(eq(journals.companyId, ctx.companyId), eq(journals.status, "pending_approval")))), "journal(s)", "/gl/journals?status=pending_approval"],
    [await n(ctx.db.select({ n: count }).from(apPayments).where(and(eq(apPayments.companyId, ctx.companyId), eq(apPayments.status, "pending_approval")))), "supplier payment(s)", "/ap/payments"],
    [await n(ctx.db.select({ n: count }).from(purchaseOrders).where(and(eq(purchaseOrders.companyId, ctx.companyId), eq(purchaseOrders.status, "pending_approval")))), "purchase order(s)", "/ap/orders?status=pending_approval"],
    [await n(ctx.db.select({ n: count }).from(expenseClaims).where(and(eq(expenseClaims.companyId, ctx.companyId), eq(expenseClaims.status, "submitted")))), "expense claim(s)", "/ap/expenses"],
    [await n(ctx.db.select({ n: count }).from(budgets).where(and(eq(budgets.companyId, ctx.companyId), eq(budgets.status, "submitted")))), "budget(s)", "/gl/budgets"],
    [await n(ctx.db.select({ n: count }).from(stockDocs).where(and(eq(stockDocs.companyId, ctx.companyId), eq(stockDocs.status, "pending_approval")))), "stock record(s)", "/inv/entries?status=pending_approval"],
    [await n(ctx.db.select({ n: count }).from(payrollRuns).where(and(eq(payrollRuns.companyId, ctx.companyId), eq(payrollRuns.status, "pending_approval")))), "payroll(s)", "/pay/runs"],
    [await n(ctx.db.select({ n: count }).from(timesheets).where(and(eq(timesheets.companyId, ctx.companyId), eq(timesheets.status, "submitted")))), "timesheet entr(ies)", "/projects/time"],
    [await n(ctx.db.select({ n: count }).from(consRuns).where(and(eq(consRuns.companyId, ctx.companyId), eq(consRuns.status, "submitted")))), "set(s) of group accounts", "/group"],
  ];
  const unapproved = await ctx.db.select({ register: registerRecords.register, n: count }).from(registerRecords).where(and(eq(registerRecords.companyId, ctx.companyId), sql`${registerRecords.approvedBy} is null`)).groupBy(registerRecords.register);
  for (const u of unapproved) if (REGISTERS[u.register]?.approve) waiting.push([u.n, `entr${u.n > 1 ? "ies" : "y"} in ${REGISTERS[u.register].title}`, `/registers/${u.register}`]);
  for (const [c, what, href] of waiting) if (c) add("medium", "Approval", `${c} ${what} waiting for approval`, href);

  for (const r of await dueRecords(ctx, today)) add(r.dueDate! < today ? "high" : "medium", REGISTERS[r.register].title, `${r.title}: ${r.dueDate! < today ? "was due" : "due"} on ${r.dueDate}`, `/registers/${r.register}`);
  const [failed] = await ctx.db.select({ n: count }).from(hubEvents).where(and(eq(hubEvents.companyId, ctx.companyId), eq(hubEvents.status, "error"))); if (failed.n) add("medium", "Accounting hub", `${failed.n} event(s) could not be posted`, "/gl/hub?status=error");
  const [repeat] = await ctx.db.select({ n: count }).from(recurringInvoices).where(and(eq(recurringInvoices.companyId, ctx.companyId), eq(recurringInvoices.isActive, true), lte(recurringInvoices.nextDate, today))); if (repeat.n) add("medium", "Receivables", `${repeat.n} recurring invoice(s) due`, "/ar/recurring");
  const [overdueActions] = await ctx.db.select({ n: count }).from(auditItems).innerJoin(auditEngagements, eq(auditEngagements.id, auditItems.engagementId)).where(and(eq(auditEngagements.companyId, ctx.companyId), eq(auditItems.kind, "finding"), sql`${auditItems.status} <> 'done'`, sql`${auditItems.actionDue} < ${today}`)); if (overdueActions.n) add("high", "Audit", `${overdueActions.n} audit finding(s) past the date promised for the fix`, "/audits");
  const [wht] = await ctx.db.select({ v: sql<string>`coalesce(sum(${withholdingEntries.amount}), 0)` }).from(withholdingEntries).where(and(eq(withholdingEntries.companyId, ctx.companyId), eq(withholdingEntries.direction, "deducted_by_us"), sql`${withholdingEntries.challanNo} is null`, lte(withholdingEntries.entryDate, today)));
  if (D(wht.v).gt(0)) add("medium", "Tax", `${rs(wht.v)} of tax withheld from suppliers is not yet deposited`, "/tax/withholding");
  for (const k of (await payrollOwed(ctx, today))?.kinds ?? []) if (D(k.left).gt(0)) add(k.kind === "salary" ? "high" : "medium", "Payroll", k.kind === "salary" ? `${rs(k.left)} of salaries is approved but not paid` : `${k.label}: ${rs(k.left)} is not yet deposited`, "/pay/runs");
  const left = daysBetween(today, period.endDate); if (left >= 0 && left <= 5) add("low", "Close", `${period.name} ends in ${left} day(s): prepare the month-end close`, "/gl/close");
  const rank = { high: 0, medium: 1, low: 2 }; return out.sort((a, b) => rank[a.level] - rank[b.level]);
}
