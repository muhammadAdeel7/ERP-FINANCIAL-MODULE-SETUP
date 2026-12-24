/** 13-week cash forecast from what is already in the system: open invoices, bills, approved orders and schedules. */
import { and, eq, isNull } from "drizzle-orm";
import { purchaseOrderLines, purchaseOrders, scheduleLines, schedules } from "@/db/schema";
import type { Ctx } from "../core/context";
import { plusDays } from "../core/dates";
import { D, round2, sum, type Decimal } from "../money";
import { openItems } from "../reports";
import { creditOverview } from "../credit";
import { cashPosition } from "./cash";

export async function cashForecast(ctx: Ctx, today: string, weeks = 13) {
  const opening = sum((await cashPosition(ctx, today)).map((c) => c.book)), end = plusDays(today, weeks * 7);
  type Flow = { label: string; date: string; amount: Decimal; detail: string };
  const flows: Flow[] = [];
  // Customers pay at their usual delay after the due date; anything already overdue is expected in week 2.
  const habit = new Map((await creditOverview(ctx, today)).rows.map((r) => [r.party.id, { late: Math.max(r.avgDaysLate, 0), promise: r.openPromise }]));
  for (const i of await openItems(ctx, "ar", today)) if (i.open.gt(0)) {
    const h = habit.get(i.partyId), usual = plusDays(i.due, h?.late ?? 0);
    flows.push({ label: "Customer receipts", date: usual > today ? usual : h?.promise?.promiseDate ?? plusDays(today, 8), amount: i.open, detail: `${i.party} ${i.number}` });
  }
  for (const i of await openItems(ctx, "ap", today)) if (i.open.gt(0)) flows.push({ label: "Supplier payments", date: i.due > today ? i.due : plusDays(today, 1), amount: i.open.neg(), detail: `${i.party} ${i.number}` });
  const orders = await ctx.db.select({ l: purchaseOrderLines, po: purchaseOrders }).from(purchaseOrderLines).innerJoin(purchaseOrders, eq(purchaseOrders.id, purchaseOrderLines.poId)).where(and(eq(purchaseOrders.companyId, ctx.companyId), eq(purchaseOrders.status, "approved")));
  for (const { l, po } of orders) {
    const v = round2(D(l.quantity).minus(l.billedQty).times(l.unitPrice)), when = plusDays(po.expectedDate && po.expectedDate > today ? po.expectedDate : today, 30);
    if (v.gt(0)) flows.push({ label: "Purchase orders not yet billed", date: when, amount: v.neg(), detail: `${po.number} ${l.description}` });
  }
  const sl = await ctx.db.select({ l: scheduleLines, s: schedules }).from(scheduleLines).innerJoin(schedules, eq(schedules.id, scheduleLines.scheduleId)).where(and(eq(schedules.companyId, ctx.companyId), eq(schedules.status, "active"), isNull(scheduleLines.journalId)));
  for (const { l, s } of sl) {
    const label = s.kind === "loan" ? "Loan instalments" : s.kind === "lease" ? "Lease payments" : s.kind === "deposit" ? "Deposits maturing" : null;
    if (label && D(l.payment).gt(0)) flows.push({ label, date: l.dueDate > today ? l.dueDate : plusDays(today, 1), amount: s.kind === "deposit" ? D(l.payment) : D(l.payment).neg(), detail: `${s.number} ${s.name}` });
  }
  const labels = ["Customer receipts", "Deposits maturing", "Supplier payments", "Purchase orders not yet billed", "Loan instalments", "Lease payments"];
  let bal = opening;
  const cols = Array.from({ length: weeks }, (_, w) => {
    const from = plusDays(today, w * 7 + 1), to = plusDays(today, (w + 1) * 7), mine = flows.filter((f) => f.date >= from && f.date <= to);
    const start = bal, amounts = labels.map((l) => sum(mine.filter((f) => f.label === l).map((f) => f.amount))), net = sum(amounts);
    bal = bal.plus(net);
    return { from, to, opening: start.toFixed(2), amounts: amounts.map((a) => a.toFixed(2)), net: net.toFixed(2), closing: bal.toFixed(2) };
  });
  const used = labels.map((label, i) => ({ label, i })).filter(({ i }) => cols.some((c) => !D(c.amounts[i]).isZero()));
  const low = cols.reduce((a, c) => (D(c.closing).lt(a.closing) ? c : a), cols[0]);
  return { opening: opening.toFixed(2), rows: used.map(({ label, i }) => ({ label, values: cols.map((c) => c.amounts[i]) })), cols, lowest: { week: low.from, amount: low.closing },
    biggest: flows.filter((f) => f.date <= end).sort((a, b) => b.amount.abs().cmp(a.amount.abs())).slice(0, 10).map((f) => ({ ...f, amount: f.amount.toFixed(2) })) };
}
