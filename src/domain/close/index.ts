/**
 * Period close: a task list per month with owners and automatic checks, ledger-to-subledger
 * reconciliations signed off by two people, and the year-end entry to retained earnings.
 */
import { and, asc, desc, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import {
  accounts, apBillLines, apBills, closeTasks, employeeAdvances, faDepreciation, faDepreciationRuns, faEvents, workOrderEntries, workOrders, fiscalYears, fixedAssets, goodsReceiptLines, goodsReceipts, items, journalLines, journals,
  periods, purchaseOrderLines, reconSignoffs, scheduleLines, schedules, users, yearEndCloses,
} from "@/db/schema";
import type { Ctx } from "../core/context";
import { assert, translateDbError } from "../core/errors";
import { audit } from "../core/audit";
import { requirePermission } from "../core/permissions";
import { plusDays } from "../core/dates";
import { D, formatMoney, sum, type Decimal } from "../money";
import { bankReconciliation, listBanks, reconciliationStatus } from "../cm/cash";
import { pendingAdditions } from "../fa/assets";
import { inTx, within } from "../core/tx";
import { closePeriod, createFiscalYear, reopenPeriod } from "../gl/periods";
import { postSystemJournal, type JournalLineInput } from "../gl/journals";
import { incomeStatement, openItems, taxReconciliation, trialBalance } from "../reports";
import { isAssetAccount } from "../ap/purchase-orders";
import { dueCount } from "../schedules";
import { stockOnHand } from "../inv/reports";
import { payrollOwed } from "../pay/runs";

async function periodOf(ctx: Ctx, id: number) {
  const [p] = await ctx.db.select().from(periods).where(and(eq(periods.id, id), eq(periods.companyId, ctx.companyId)));
  assert(p, "Period not found."); return p;
}
type Period = typeof periods.$inferSelect;

// ───────────── Automatic checks ─────────────
const n = async (q: Promise<{ n: number }[]>) => (await q)[0].n;
const count = sql<number>`count(*)::int`;
type Check = { ok: boolean; detail: string };
const CHECKS: Record<string, (ctx: Ctx, p: Period) => Promise<Check>> = {
  journals: async (ctx, p) => { const c = await n(ctx.db.select({ n: count }).from(journals).where(and(eq(journals.companyId, ctx.companyId), eq(journals.periodId, p.id), inArray(journals.status, ["draft", "pending_approval", "approved"])))); return { ok: !c, detail: c ? `${c} journal(s) not posted` : "All journals posted" }; },
  bills: async (ctx, p) => { const c = await n(ctx.db.select({ n: count }).from(apBills).where(and(eq(apBills.companyId, ctx.companyId), eq(apBills.status, "draft"), lte(apBills.billDate, p.endDate)))); return { ok: !c, detail: c ? `${c} supplier bill(s) still in draft` : "No draft bills" }; },
  schedules: async (ctx, p) => { const c = await dueCount(ctx, p.endDate); return { ok: !c, detail: c ? `${c} lease, loan, prepaid or deferred entr${c > 1 ? "ies" : "y"} due` : "All scheduled entries posted" }; },
  reversals: async (ctx, p) => { const c = await n(ctx.db.select({ n: count }).from(journals).where(and(eq(journals.companyId, ctx.companyId), eq(journals.status, "posted"), lte(journals.autoReverseOn, p.endDate), isNull(journals.reversedById)))); return { ok: !c, detail: c ? `${c} accrual(s) due to reverse` : "No reversals waiting" }; },
  depreciation: async (ctx, p) => {
    const [assets, run, add] = [await n(ctx.db.select({ n: count }).from(fixedAssets).where(and(eq(fixedAssets.companyId, ctx.companyId), eq(fixedAssets.status, "active"), lte(fixedAssets.inServiceDate, p.endDate)))), await n(ctx.db.select({ n: count }).from(faDepreciationRuns).where(and(eq(faDepreciationRuns.companyId, ctx.companyId), eq(faDepreciationRuns.periodId, p.id)))), await pendingAdditions(ctx)];
    const waiting = add.filter((a) => a.billDate <= p.endDate).length;
    return { ok: (!assets || !!run) && !waiting, detail: waiting ? `${waiting} purchased asset(s) not added to the register` : assets && !run ? "Depreciation not run" : "Depreciation posted" };
  },
  banks: async (ctx, p) => { const r = await reconciliationStatus(ctx, p.startDate, p.endDate); return { ok: r.ok, detail: r.ok ? "Every bank reconciled" : r.problems.join("; ") }; },
  recon: async (ctx, p) => { const r = await reconciliations(ctx, p.id), open = r.rows.filter((x) => (x.unproven || !D(x.difference).isZero()) && !x.signoff?.reviewedAt); return { ok: !open.length, detail: open.length ? `Unexplained differences: ${open.map((x) => x.label).join(", ")}` : "Ledger agrees to every subledger, or the difference is signed off" }; },
  suspense: async (ctx, p) => { const b = (await trialBalance(ctx, "1900-01-01", p.endDate)).lines.filter((l) => l.code === "9000" && !D(l.closing).isZero()); return { ok: !b.length, detail: b.length ? `Suspense holds Rs ${formatMoney(b[0].closing)}` : "Suspense is nil" }; },
};

export const DEFAULT_TASKS: { seq: number; title: string; check?: keyof typeof CHECKS; href?: string; after?: number; day: number }[] = [
  { seq: 1, title: "Enter and post all supplier bills", check: "bills", href: "/ap/bills", day: 2 },
  { seq: 2, title: "Post lease, loan, prepaid and deferred revenue entries", check: "schedules", href: "/gl/schedules", day: 2 },
  { seq: 3, title: "Reverse last month's accruals", check: "reversals", href: "/gl/close", day: 2 },
  { seq: 4, title: "Enter accruals for costs not yet billed", href: "/gl/journals/new", after: 1, day: 3 },
  { seq: 5, title: "Add new assets and run depreciation", check: "depreciation", href: "/fa/depreciation", after: 1, day: 3 },
  { seq: 6, title: "Reconcile every bank account", check: "banks", href: "/cm/statements", day: 3 },
  { seq: 7, title: "Revalue foreign-currency bank accounts", href: "/cm/rates", after: 6, day: 4 },
  { seq: 8, title: "Review expected credit losses", href: "/ar/collections/ecl", day: 4 },
  { seq: 9, title: "Approve and post all journals", check: "journals", href: "/gl/journals?status=pending_approval", after: 4, day: 5 },
  { seq: 10, title: "Clear suspense", check: "suspense", href: "/gl/accounts", after: 9, day: 5 },
  { seq: 11, title: "Reconcile the ledger to its subledgers", check: "recon", href: "/gl/reconciliations", after: 9, day: 6 },
  { seq: 12, title: "Review the results against budget and last month", href: "/reports/financials", after: 11, day: 7 },
];

export async function startClose(ctx: Ctx, periodId: number) {
  requirePermission(ctx, "close.manage");
  const p = await periodOf(ctx, periodId);
  assert(p.status === "open", `${p.name} is already closed.`);
  await ctx.db.transaction(async (tx) => {
    const added = await tx.insert(closeTasks).values(DEFAULT_TASKS.map((t) => ({ companyId: ctx.companyId, periodId, seq: t.seq, title: t.title, dependsOnSeq: t.after ?? null, dueDate: plusDays(p.endDate, t.day) }))).onConflictDoNothing().returning();
    assert(added.length, `The close of ${p.name} has already started.`);
    await audit(tx, ctx, { entity: "close", entityId: periodId, action: "create", newValues: { name: p.name, tasks: added.length } });
  });
}

export async function closeStatus(ctx: Ctx, periodId: number) {
  const p = await periodOf(ctx, periodId);
  const rows = await ctx.db.select({ t: closeTasks, by: users.name }).from(closeTasks).leftJoin(users, eq(users.id, closeTasks.doneBy)).where(and(eq(closeTasks.companyId, ctx.companyId), eq(closeTasks.periodId, periodId))).orderBy(asc(closeTasks.seq));
  const today = new Date().toISOString().slice(0, 10), out = [];
  for (const { t, by } of rows) {
    const def = DEFAULT_TASKS.find((d) => d.seq === t.seq), check = def?.check ? await CHECKS[def.check](ctx, p) : null;
    const before = rows.find((r) => r.t.seq === t.dependsOnSeq)?.t;
    out.push({ ...t, by, check, href: def?.href ?? null, blockedBy: before && !before.doneAt ? before.title : null, late: !t.doneAt && !!t.dueDate && t.dueDate < today });
  }
  return { period: p, tasks: out, done: out.filter((t) => t.doneAt).length };
}

/** Tick a task off. If the system can check it, the check has to pass; otherwise a person vouches for it. */
export async function completeTask(ctx: Ctx, taskId: number, note?: string) {
  requirePermission(ctx, "close.manage");
  const [t] = await ctx.db.select().from(closeTasks).where(and(eq(closeTasks.id, taskId), eq(closeTasks.companyId, ctx.companyId)));
  assert(t, "Task not found.");
  const cur = (await closeStatus(ctx, t.periodId)).tasks.find((x) => x.id === taskId)!;
  assert(!cur.doneAt, "This task is already done."); assert(!cur.blockedBy, `Finish "${cur.blockedBy}" first.`); assert(!cur.check || cur.check.ok, `Not ready: ${cur.check?.detail}.`);
  await ctx.db.transaction(async (tx) => {
    await tx.update(closeTasks).set({ doneBy: ctx.userId, doneAt: new Date(), note: note?.trim() || null }).where(eq(closeTasks.id, taskId));
    await audit(tx, ctx, { entity: "close_task", entityId: taskId, action: "approve", newValues: { name: t.title }, reason: note });
  });
}
export async function reopenTask(ctx: Ctx, taskId: number) {
  requirePermission(ctx, "close.manage");
  await ctx.db.transaction(async (tx) => {
    const [t] = await tx.update(closeTasks).set({ doneBy: null, doneAt: null }).where(and(eq(closeTasks.id, taskId), eq(closeTasks.companyId, ctx.companyId))).returning(); assert(t, "Task not found.");
    await audit(tx, ctx, { entity: "close_task", entityId: taskId, action: "reopen", newValues: { name: t.title } });
  });
}
export async function saveTask(ctx: Ctx, i: { id?: number | null; periodId: number; title: string; ownerId?: number | null; dueDate?: string | null }) {
  requirePermission(ctx, "close.manage"); assert(i.title?.trim(), "Describe the task.");
  await periodOf(ctx, i.periodId);
  await ctx.db.transaction(async (tx) => {
    const v = { title: i.title.trim(), ownerId: i.ownerId ?? null, dueDate: i.dueDate || null };
    let id = i.id ?? null;
    if (id) { const [t] = await tx.update(closeTasks).set(v).where(and(eq(closeTasks.id, id), eq(closeTasks.companyId, ctx.companyId))).returning(); assert(t, "Task not found."); }
    else {
      // Added tasks are numbered from 101, clear of the standard ones.
      const [m] = await tx.select({ s: sql<number>`greatest(coalesce(max(${closeTasks.seq}), 0), 100)::int` }).from(closeTasks).where(and(eq(closeTasks.companyId, ctx.companyId), eq(closeTasks.periodId, i.periodId)));
      [{ id }] = await tx.insert(closeTasks).values({ ...v, companyId: ctx.companyId, periodId: i.periodId, seq: m.s + 1 }).returning({ id: closeTasks.id });
    }
    await audit(tx, ctx, { entity: "close_task", entityId: id, action: i.id ? "update" : "create", newValues: { name: v.title, ...v } });
  });
}

// ───────────── Reconciliations ─────────────
/** Ledger against subledger for every area, at the end of a period. Both sides are shown in their natural (positive) direction. */
export async function reconciliations(ctx: Ctx, periodId: number) {
  const p = await periodOf(ctx, periodId), at = p.endDate;
  const tb = (await trialBalance(ctx, "1900-01-01", at)).lines;
  const gl = (codes: (c: string) => boolean, sign = 1) => sum(tb.filter((l) => codes(l.code)).map((l) => l.closing)).times(sign);
  const is = (...cs: string[]) => (c: string) => cs.includes(c);
  const rows: { area: string; label: string; ledger: Decimal; subledger: Decimal; source: string }[] = [];
  const add = (area: string, label: string, ledger: Decimal, subledger: Decimal, source: string) => rows.push({ area, label, ledger, subledger, source });

  add("ar", "Trade receivables", gl(is("1100")), sum((await openItems(ctx, "ar", at)).map((x) => x.open)), "Open customer invoices");
  add("ap", "Trade payables", gl(is("2010"), -1), sum((await openItems(ctx, "ap", at)).map((x) => x.open)), "Open supplier bills");

  // Goods received not invoiced: value received less value billed, at order prices.
  const got = await ctx.db.select({ v: goodsReceiptLines.amount, a: accounts }).from(goodsReceiptLines).innerJoin(goodsReceipts, eq(goodsReceipts.id, goodsReceiptLines.receiptId)).innerJoin(purchaseOrderLines, eq(purchaseOrderLines.id, goodsReceiptLines.poLineId)).innerJoin(accounts, eq(accounts.id, purchaseOrderLines.accountId))
    .where(and(eq(goodsReceipts.companyId, ctx.companyId), eq(goodsReceipts.status, "posted"), lte(goodsReceipts.receiptDate, at)));
  const billed = await ctx.db.select({ v: sql<string>`round(${apBillLines.quantity} * ${purchaseOrderLines.unitPrice}, 2)`, a: accounts }).from(apBillLines).innerJoin(apBills, eq(apBills.id, apBillLines.billId)).innerJoin(purchaseOrderLines, eq(purchaseOrderLines.id, apBillLines.poLineId)).innerJoin(accounts, eq(accounts.id, purchaseOrderLines.accountId))
    .where(and(eq(apBills.companyId, ctx.companyId), eq(apBills.status, "posted"), eq(apBills.docType, "bill"), lte(apBills.billDate, at)));
  add("grni", "Goods received not invoiced", gl(is("2040"), -1), sum(got.filter((x) => !isAssetAccount(x.a)).map((x) => x.v)).minus(sum(billed.filter((x) => !isAssetAccount(x.a)).map((x) => x.v))), "Receipts on purchase orders not yet billed");

  const stock = await ctx.db.select().from(items).where(and(eq(items.companyId, ctx.companyId), eq(items.stocked, true))), stockCodes = new Set((await ctx.db.select().from(accounts).where(eq(accounts.companyId, ctx.companyId))).filter((a) => stock.some((i) => i.inventoryAccountId === a.id)).map((a) => a.code));
  if (stock.length) add("stock", "Stock at cost", gl((c) => stockCodes.has(c)), D((await stockOnHand(ctx, at)).total), "Stock records, quantity at cost");

  const assets = await ctx.db.select({ a: fixedAssets, billDate: apBills.billDate, jDate: journals.journalDate }).from(fixedAssets).leftJoin(apBills, eq(apBills.id, fixedAssets.apBillId)).leftJoin(journals, eq(journals.id, fixedAssets.additionJournalId)).where(eq(fixedAssets.companyId, ctx.companyId));
  const live = assets.filter((x) => (x.jDate ?? x.billDate ?? x.a.inServiceDate) <= at && !(x.a.status === "retired" && x.a.retiredOn! <= at)), liveIds = new Set(live.map((x) => x.a.id));
  // Revaluations, impairments and splits after the date are taken back out; depreciation effects up to it are added.
  const events = await ctx.db.select({ e: faEvents }).from(faEvents).innerJoin(fixedAssets, eq(fixedAssets.id, faEvents.assetId)).where(eq(fixedAssets.companyId, ctx.companyId));
  const later = sum(events.filter(({ e }) => liveIds.has(e.assetId) && e.eventDate > at).map(({ e }) => e.costChange)), adjusted = sum(events.filter(({ e }) => liveIds.has(e.assetId) && e.eventDate <= at).map(({ e }) => e.deprChange));
  const depr = await ctx.db.select({ id: faDepreciation.assetId, v: faDepreciation.amount }).from(faDepreciation).innerJoin(periods, eq(periods.id, faDepreciation.periodId)).where(and(eq(periods.companyId, ctx.companyId), lte(periods.endDate, at)));
  add("fa_cost", "Fixed assets, cost", gl((c) => c >= "1500" && c < "1590" && c !== "1570"), sum(live.map((x) => x.a.cost)).minus(later), "Asset register (work in progress is not in the register)");
  add("fa_depr", "Accumulated depreciation", gl((c) => c >= "1600" && c < "1670", -1), sum(depr.filter((d) => liveIds.has(d.id)).map((d) => d.v)).plus(adjusted), "Asset register");
  const wip = await ctx.db.select({ v: sql<string>`coalesce(sum(${workOrderEntries.amount}), 0)` }).from(workOrderEntries).innerJoin(workOrders, eq(workOrders.id, workOrderEntries.workOrderId)).where(and(eq(workOrders.companyId, ctx.companyId), lte(workOrderEntries.entryDate, at)));
  if (!D(wip[0].v).isZero()) add("wip", "Work in process", gl(is("1310")), D(wip[0].v), "Open work orders");

  // Schedule balances after the last line posted by the date.
  const sch = await ctx.db.select().from(schedules).where(and(eq(schedules.companyId, ctx.companyId), lte(schedules.startDate, at)));
  const posted = await ctx.db.select({ sid: scheduleLines.scheduleId, seq: scheduleLines.seq, bal: scheduleLines.balance }).from(scheduleLines).innerJoin(schedules, eq(schedules.id, scheduleLines.scheduleId)).where(and(eq(schedules.companyId, ctx.companyId), lte(scheduleLines.dueDate, at), sql`${scheduleLines.journalId} is not null`));
  const schedule = (kind: string) => sum(sch.filter((s) => s.kind === kind && !(s.status === "terminated" && s.closedOn! <= at)).map((s) => posted.filter((x) => x.sid === s.id).sort((a, b) => b.seq - a.seq)[0]?.bal ?? s.amount));
  add("leases", "Lease liabilities", gl(is("2510", "2420"), -1), schedule("lease"), "Lease schedules");
  add("loans", "Loans", gl(is("2500", "2410", "2400"), -1), schedule("loan"), "Loan schedules");
  add("prepaid", "Prepaid expenses", gl(is("1400")), schedule("prepaid"), "Prepaid schedules");
  add("deposits", "Term deposits", gl(is("1710")), schedule("deposit"), "Deposit schedules");

  const adv = await ctx.db.select().from(employeeAdvances).where(and(eq(employeeAdvances.companyId, ctx.companyId), lte(employeeAdvances.advanceDate, at)));
  add("advances", "Staff advances", gl(is("1130")), sum(adv.map((a) => D(a.amount).minus(a.settled))), "Advances not yet settled");
  const pay = await payrollOwed(ctx, at), PAY_LABEL: Record<string, string> = { salary: "Salaries payable", tax: "Salary tax to deposit", eobi: "EOBI payable", sessi: "SESSI payable", pf: "Provident fund payable" };
  for (const k of pay?.kinds ?? []) add(`pay_${k.kind}`, PAY_LABEL[k.kind], gl(is(k.account), -1), D(k.left), "Payroll, posted but not yet paid over");
  if (pay) add("pay_gratuity", "Gratuity provision", gl(is("2370"), -1), D(pay.gratuity), "Payroll, set aside less paid");
  for (const { b } of await listBanks(ctx)) {
    const r = await bankReconciliation(ctx, b.id, at);
    if (r.lastStatement || !D(r.bookBalance).isZero()) add(`bank_${b.id}`, b.name, D(r.adjustedBook), D(r.adjustedBank), r.lastStatement ? "Bank statement, adjusted for items in transit" : "No bank statement or cash count entered");
  }
  for (const j of ["FBR", "SRB"]) {
    const [out, inp] = (await taxReconciliation(ctx, p.id, j)).checks;
    add(`tax_${j}`, `Sales tax for the month, ${j}`, D(out.ledger).minus(inp.ledger), D(out.register).minus(inp.register), "Sales and purchase registers");
  }
  const signs = await ctx.db.select().from(reconSignoffs).where(and(eq(reconSignoffs.companyId, ctx.companyId), eq(reconSignoffs.periodId, periodId)));
  const names = new Map((await ctx.db.select({ id: users.id, name: users.name }).from(users).where(eq(users.companyId, ctx.companyId))).map((u) => [u.id, u.name]));
  return {
    period: p,
    rows: rows.filter((r) => !(r.ledger.isZero() && r.subledger.isZero())).map((r) => {
      const s = signs.find((x) => x.area === r.area);
      // A sign-off is for the figures it saw: later postings make it out of date.
      const current = s && D(s.ledger).eq(r.ledger) && D(s.subledger).eq(r.subledger);
      return { ...r, ledger: r.ledger.toFixed(2), subledger: r.subledger.toFixed(2), unproven: r.source.startsWith("No bank statement"), difference: r.ledger.minus(r.subledger).toFixed(2), stale: !!s && !current,
        signoff: current ? { ...s, preparedName: names.get(s.preparedBy)!, reviewedName: s.reviewedBy ? names.get(s.reviewedBy)! : null } : null };
    }),
  };
}

export async function signRecon(ctx: Ctx, periodId: number, area: string, explanation?: string) {
  requirePermission(ctx, "close.manage");
  const r = (await reconciliations(ctx, periodId)).rows.find((x) => x.area === area); assert(r, "Nothing to reconcile here.");
  assert(!r.unproven || (explanation?.trim().length ?? 0) >= 10, "There is no statement to compare with. Say how the balance was checked, for example the cash count and who did it.");
  assert(D(r.difference).isZero() || (explanation?.trim().length ?? 0) >= 10, "Explain the difference (at least 10 characters).");
  await ctx.db.transaction(async (tx) => {
    const v = { ledger: r.ledger, subledger: r.subledger, explanation: explanation?.trim() || null, preparedBy: ctx.userId, preparedAt: new Date(), reviewedBy: null, reviewedAt: null };
    const [s] = await tx.insert(reconSignoffs).values({ ...v, companyId: ctx.companyId, periodId, area }).onConflictDoUpdate({ target: [reconSignoffs.companyId, reconSignoffs.periodId, reconSignoffs.area], set: v }).returning();
    await audit(tx, ctx, { entity: "reconciliation", entityId: s.id, action: "submit", newValues: { name: r.label, difference: r.difference }, reason: explanation });
  });
}
export async function reviewRecon(ctx: Ctx, periodId: number, area: string) {
  requirePermission(ctx, "close.review");
  const r = (await reconciliations(ctx, periodId)).rows.find((x) => x.area === area);
  assert(r?.signoff, "The figures changed since this was prepared. It must be prepared again."); assert(!r.signoff.reviewedAt, "Already reviewed.");
  assert(r.signoff.preparedBy !== ctx.userId, "You prepared this reconciliation, so someone else must review it.");
  await ctx.db.transaction(async (tx) => {
    await tx.update(reconSignoffs).set({ reviewedBy: ctx.userId, reviewedAt: new Date() }).where(eq(reconSignoffs.id, r.signoff!.id));
    await audit(tx, ctx, { entity: "reconciliation", entityId: r.signoff!.id, action: "approve", newValues: { name: r.label, difference: r.difference } });
  });
}

// ───────────── Year-end ─────────────
export async function yearEndStatus(ctx: Ctx) {
  const fys = await ctx.db.select().from(fiscalYears).where(eq(fiscalYears.companyId, ctx.companyId)).orderBy(asc(fiscalYears.startDate));
  const closes = await ctx.db.select({ c: yearEndCloses, by: users.name, journal: journals.number }).from(yearEndCloses).innerJoin(users, eq(users.id, yearEndCloses.createdBy)).innerJoin(journals, eq(journals.id, yearEndCloses.journalId)).where(eq(yearEndCloses.companyId, ctx.companyId)).orderBy(desc(yearEndCloses.id));
  const out = [];
  for (const fy of fys) out.push({ fy, profit: (await incomeStatement(ctx, fy.startDate, fy.endDate)).profitAfterTax, close: closes.find((c) => c.c.fiscalYearId === fy.id && !c.c.undoneJournalId) ?? null });
  return out;
}

const PL = ["revenue", "cost_of_sales", "operating_expense", "other", "income_tax"];
/** Move the year's profit to retained earnings, leaving every income and expense account at nil for the new year. */
export async function closeYear(ctx: Ctx, fiscalYearId: number) {
  requirePermission(ctx, "yearend.close");
  const status = await yearEndStatus(ctx), i = status.findIndex((s) => s.fy.id === fiscalYearId), cur = status[i]; assert(cur, "Fiscal year not found.");
  assert(!cur.close, `${cur.fy.code} is already closed (${cur.close?.journal}).`);
  // Earlier years come first, except those with nothing to close: years added for old records may stay empty.
  for (const s of status.slice(0, i)) if (!s.close) assert(!(await trialBalance(ctx, s.fy.startDate, s.fy.endDate)).lines.some((l) => PL.includes(l.class) && !D(l.closing).isZero()), `Close ${s.fy.code} first.`);
  assert(cur.fy.endDate < new Date().toISOString().slice(0, 10), `${cur.fy.code} has not ended yet (it ends on ${cur.fy.endDate}).`);
  const ps = await ctx.db.select().from(periods).where(eq(periods.fiscalYearId, fiscalYearId)).orderBy(asc(periods.startDate)), last = ps[ps.length - 1];
  const open = ps.slice(0, -1).filter((p) => p.status === "open"); assert(!open.length, `Close these months first: ${open.map((p) => p.name).join(", ")}.`);
  assert(last.status === "open", `${last.name} must be open to post the year-end entry. Close it afterwards.`);
  const c = await CHECKS.journals(ctx, last); assert(c.ok, `${c.detail} in ${last.name}.`);
  const tb = (await trialBalance(ctx, cur.fy.startDate, cur.fy.endDate)).lines.filter((l) => PL.includes(l.class) && !D(l.closing).isZero());
  assert(tb.length, "There is no income or expense to close.");
  const net = sum(tb.map((l) => l.closing)); // debit-positive: a loss
  const lines: JournalLineInput[] = tb.map((l) => ({ accountId: l.id, ...(D(l.closing).gt(0) ? { credit: l.closing } : { debit: D(l.closing).abs().toFixed(2) }) }));
  if (!net.isZero()) lines.push({ accountCode: "3040", ...(net.gt(0) ? { debit: net.toFixed(2) } : { credit: net.abs().toFixed(2) }), description: `${net.gt(0) ? "Loss" : "Profit"} for ${cur.fy.code}` });
  try {
    return await ctx.db.transaction(async (tx) => {
      const j = await postSystemJournal(tx, ctx, { journalDate: cur.fy.endDate, source: "close", description: `Year-end close of ${cur.fy.code}`, sourceDocType: "year_end", sourceDocId: cur.fy.id, sourceDocNo: cur.fy.code, lines });
      const [y] = await tx.insert(yearEndCloses).values({ companyId: ctx.companyId, fiscalYearId, profit: net.neg().toFixed(2), journalId: j.id, createdBy: ctx.userId }).returning();
      await audit(tx, ctx, { entity: "year_end", entityId: y.id, action: "close", newValues: { name: cur.fy.code, amount: net.neg().toFixed(2), journal: j.number } });
      return { journalId: j.id };
    });
  } catch (e) { translateDbError(e); }
}
/** Undo a year-end entry (for audit adjustments): posts the opposite, so the year can be adjusted and closed again. */
export async function undoYearEnd(ctx: Ctx, fiscalYearId: number, reason: string) {
  requirePermission(ctx, "yearend.close"); assert((reason?.trim().length ?? 0) >= 10, "Give a reason of at least 10 characters.");
  const status = await yearEndStatus(ctx), i = status.findIndex((s) => s.fy.id === fiscalYearId), cur = status[i]; assert(cur?.close, "This year is not closed.");
  assert(!status.slice(i + 1).some((s) => s.close), "Undo the later year first.");
  try {
    await ctx.db.transaction(async (tx) => {
      const ls = await tx.select().from(journalLines).where(eq(journalLines.journalId, cur.close!.c.journalId)).orderBy(asc(journalLines.lineNo));
      const j = await postSystemJournal(tx, ctx, { journalDate: cur.fy.endDate, source: "close", description: `Year-end close of ${cur.fy.code} undone: ${reason.trim()}`, sourceDocType: "year_end", sourceDocId: cur.fy.id, sourceDocNo: cur.fy.code, lines: ls.map((l) => ({ accountId: l.accountId, debit: l.credit, credit: l.debit })) });
      await tx.update(yearEndCloses).set({ undoneJournalId: j.id }).where(eq(yearEndCloses.id, cur.close!.c.id));
      await audit(tx, ctx, { entity: "year_end", entityId: cur.close!.c.id, action: "reopen", newValues: { name: cur.fy.code, journal: j.number }, reason });
    });
  } catch (e) { translateDbError(e); }
}
/** Add years before the first one, for records from an older system. Their months start open. Returns the codes, oldest first. */
export async function addEarlierYears(ctx: Ctx, count: number) {
  requirePermission(ctx, "yearend.close"); assert(Number.isInteger(count) && count >= 1 && count <= 10, "Enter how many years to add, from 1 to 10.");
  return inTx(ctx, async (tx) => {
    const [first] = await tx.select().from(fiscalYears).where(eq(fiscalYears.companyId, ctx.companyId)).orderBy(asc(fiscalYears.startDate)).limit(1); assert(first, "No fiscal year found.");
    const [y, m] = first.startDate.split("-").map(Number), codes: string[] = [];
    for (let i = 1; i <= count; i++) {
      const { fiscalYear: f } = await createFiscalYear(tx, ctx.companyId, y - i, m); codes.unshift(f.code);
      await audit(tx, ctx, { entity: "period", entityId: f.id, action: "create", newValues: { name: f.code, startDate: f.startDate, endDate: f.endDate } });
    }
    return codes;
  });
}
/** Open every closed month at once, for entering old records. Years that have been closed at year-end stay shut. Returns the months opened. */
export async function openAllPeriods(ctx: Ctx, reason: string) {
  requirePermission(ctx, "period.reopen"); assert((reason?.trim().length ?? 0) >= 10, "Give a reason of at least 10 characters. It is kept in the change history.");
  const done = new Set((await yearEndStatus(ctx)).filter((s) => s.close).map((s) => s.fy.id));
  return inTx(ctx, async (tx) => {
    const shut = (await tx.select().from(periods).where(and(eq(periods.companyId, ctx.companyId), eq(periods.status, "closed"))).orderBy(asc(periods.startDate))).filter((p) => !done.has(p.fiscalYearId));
    assert(shut.length, "Every month is already open, apart from years that are closed at year-end."); for (const p of shut) await reopenPeriod(within(ctx, tx), p.id, reason); return shut.map((p) => p.name);
  });
}
/** Close every open month of one year that has ended, once its old records are in. */
export async function closeYearMonths(ctx: Ctx, fiscalYearId: number, today = new Date().toISOString().slice(0, 10)) {
  requirePermission(ctx, "period.close");
  return inTx(ctx, async (tx) => {
    const open = (await tx.select().from(periods).where(and(eq(periods.companyId, ctx.companyId), eq(periods.fiscalYearId, fiscalYearId), eq(periods.status, "open"))).orderBy(asc(periods.startDate))).filter((p) => p.endDate < today);
    assert(open.length, "No open month of this year has ended."); for (const p of open) await closePeriod(within(ctx, tx), p.id); return open.length;
  });
}
/** Add the fiscal year after the last one, with its twelve open months. */
export async function addNextYear(ctx: Ctx) {
  requirePermission(ctx, "yearend.close");
  const [last] = await ctx.db.select().from(fiscalYears).where(eq(fiscalYears.companyId, ctx.companyId)).orderBy(desc(fiscalYears.endDate)).limit(1); assert(last, "No fiscal year found.");
  const start = plusDays(last.endDate, 1), [y, m] = start.split("-").map(Number);
  return ctx.db.transaction(async (tx) => {
    const r = await createFiscalYear(tx, ctx.companyId, y, m);
    await audit(tx, ctx, { entity: "period", entityId: r.fiscalYear.id, action: "create", newValues: { name: r.fiscalYear.code, startDate: r.fiscalYear.startDate, endDate: r.fiscalYear.endDate } });
    return r.fiscalYear.code;
  });
}
