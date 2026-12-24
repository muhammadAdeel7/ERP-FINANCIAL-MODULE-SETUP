/**
 * Figures for the financial dashboards. Everything is computed from posted journals (and the
 * subledgers that feed them), so dashboard totals agree with the trial balance and statements.
 */
import { and, asc, eq, gte, inArray, lte, ne, or, isNull, sql } from "drizzle-orm";
import {
  accounts, apBills, arInvoices, assetCategories, bankAccounts, departments, faDepreciation, fixedAssets, fiscalYears,
  journalLines, journals, periods, withholdingEntries,
} from "@/db/schema";
import type { Ctx } from "./core/context";
import { D, sum } from "./money";
import { postedFilter } from "./gl/journals";
import { aging, incomeStatement } from "./reports";
import { currentPeriod } from "./dashboard";

const CURRENT_ASSET_CATS = ["Cash and bank", "Receivables", "Inventory", "Prepayments", "Tax assets"];
const CURRENT_LIAB_CATS = ["Payables", "Payroll liabilities", "Short-term financing", "Tax liabilities"];

export async function fiscalContext(ctx: Ctx) {
  const p = await currentPeriod(ctx);
  const [fy] = await ctx.db.select().from(fiscalYears).where(eq(fiscalYears.id, p.fiscalYearId));
  const ps = await ctx.db.select().from(periods).where(eq(periods.fiscalYearId, fy.id)).orderBy(asc(periods.startDate));
  return { period: p, fy, periods: ps, elapsed: ps.filter((x) => x.startDate <= p.endDate) };
}

/** Signed balances (Dr +) per account class/category up to a date. */
async function balancesBy(ctx: Ctx, asOf: string) {
  return ctx.db.select({ class: accounts.class, category: accounts.category, code: accounts.code, bal: sql<string>`coalesce(sum(${journalLines.debit} - ${journalLines.credit}), 0)` })
    .from(journalLines).innerJoin(journals, eq(journals.id, journalLines.journalId)).innerJoin(accounts, eq(accounts.id, journalLines.accountId))
    .where(and(eq(journals.companyId, ctx.companyId), postedFilter(), lte(journals.journalDate, asOf)))
    .groupBy(accounts.class, accounts.category, accounts.code);
}

/** Monthly revenue, cost of sales, operating expenses and net profit for the fiscal year. */
export async function monthlyProfit(ctx: Ctx, periodIds: number[]) {
  if (!periodIds.length) return [];
  const rows = await ctx.db.select({ periodId: journals.periodId, class: accounts.class, amt: sql<string>`coalesce(sum(${journalLines.credit} - ${journalLines.debit}), 0)` })
    .from(journalLines).innerJoin(journals, eq(journals.id, journalLines.journalId)).innerJoin(accounts, eq(accounts.id, journalLines.accountId))
    .where(and(eq(journals.companyId, ctx.companyId), postedFilter(), ne(journals.source, "close"), inArray(journals.periodId, periodIds),
      inArray(accounts.class, ["revenue", "cost_of_sales", "operating_expense", "other", "income_tax"])))
    .groupBy(journals.periodId, accounts.class);
  const get = (pid: number, cls: string) => D(rows.find((r) => r.periodId === pid && r.class === cls)?.amt ?? 0);
  return periodIds.map((pid) => {
    const revenue = get(pid, "revenue"), cos = get(pid, "cost_of_sales").neg(), opex = get(pid, "operating_expense").neg();
    const net = revenue.minus(cos).minus(opex).plus(get(pid, "other")).plus(get(pid, "income_tax"));
    return { periodId: pid, revenue: revenue.toFixed(2), cos: cos.toFixed(2), opex: opex.toFixed(2), expenses: cos.plus(opex).toFixed(2), net: net.toFixed(2) };
  });
}

/** Cost of sales and operating expenses by department segment for a date range. */
export async function expenseByDepartment(ctx: Ctx, from: string, to: string) {
  const rows = await ctx.db.select({ dept: departments.code, name: departments.name, cls: accounts.class, amt: sql<string>`coalesce(sum(${journalLines.debit} - ${journalLines.credit}), 0)` })
    .from(journalLines).innerJoin(journals, eq(journals.id, journalLines.journalId)).innerJoin(accounts, eq(accounts.id, journalLines.accountId))
    .leftJoin(departments, eq(departments.id, journalLines.departmentId))
    .where(and(eq(journals.companyId, ctx.companyId), postedFilter(), ne(journals.source, "close"), gte(journals.journalDate, from), lte(journals.journalDate, to),
      inArray(accounts.class, ["cost_of_sales", "operating_expense"])))
    .groupBy(departments.code, departments.name, accounts.class);
  const all = await ctx.db.select().from(departments).where(eq(departments.companyId, ctx.companyId)).orderBy(asc(departments.code));
  const out = [...all.map((d) => ({ code: d.code, name: d.name })), { code: "—", name: "Not assigned to a department" }].map((d) => {
    const mine = rows.filter((r) => (r.dept ?? "—") === d.code);
    return { ...d, cos: sum(mine.filter((r) => r.cls === "cost_of_sales").map((r) => r.amt)).toFixed(2), opex: sum(mine.filter((r) => r.cls === "operating_expense").map((r) => r.amt)).toFixed(2),
      total: sum(mine.map((r) => r.amt)).toFixed(2) };
  });
  return out.filter((d) => d.code !== "—" || !D(d.total).isZero());
}

/** Top operating-expense accounts for a range. */
export async function topExpenses(ctx: Ctx, from: string, to: string, limit = 8) {
  const rows = await ctx.db.select({ code: accounts.code, name: accounts.name, amt: sql<string>`coalesce(sum(${journalLines.debit} - ${journalLines.credit}), 0)` })
    .from(journalLines).innerJoin(journals, eq(journals.id, journalLines.journalId)).innerJoin(accounts, eq(accounts.id, journalLines.accountId))
    .where(and(eq(journals.companyId, ctx.companyId), postedFilter(), ne(journals.source, "close"), gte(journals.journalDate, from), lte(journals.journalDate, to),
      inArray(accounts.class, ["cost_of_sales", "operating_expense"])))
    .groupBy(accounts.code, accounts.name);
  return rows.map((r) => ({ ...r, amt: D(r.amt).toFixed(2) })).filter((r) => D(r.amt).gt(0)).sort((a, b) => D(b.amt).cmp(a.amt)).slice(0, limit);
}

/** Headline KPIs for the executive dashboard. */
export async function executiveKpis(ctx: Ctx) {
  const fc = await fiscalContext(ctx);
  const asOf = fc.period.endDate;
  const [ytd, mtd, bal] = await Promise.all([incomeStatement(ctx, fc.fy.startDate, asOf), incomeStatement(ctx, fc.period.startDate, asOf), balancesBy(ctx, asOf)]);
  const byCat = (cats: string[], cls: string) => sum(bal.filter((b) => b.class === cls && cats.includes(b.category)).map((b) => b.bal));
  const cash = sum(bal.filter((b) => b.category === "Cash and bank").map((b) => b.bal));
  const ar = sum(bal.filter((b) => b.code === "1100").map((b) => b.bal));
  const ap = sum(bal.filter((b) => b.code === "2010").map((b) => b.bal)).neg();
  const currentAssets = byCat(CURRENT_ASSET_CATS, "asset"), currentLiabs = byCat(CURRENT_LIAB_CATS, "liability").neg();
  const days = Math.max(1, Math.round((Date.parse(asOf) - Date.parse(fc.fy.startDate)) / 86_400_000) + 1);
  const revenue = D(ytd.revenue.total), cost = D(ytd.cos.total).plus(ytd.opex.total);
  const [sales] = await ctx.db.select({ v: sql<string>`coalesce(sum(${arInvoices.total}), 0)` }).from(arInvoices)
    .where(and(eq(arInvoices.companyId, ctx.companyId), eq(arInvoices.status, "posted"), eq(arInvoices.docType, "invoice"), gte(arInvoices.invoiceDate, fc.fy.startDate), lte(arInvoices.invoiceDate, asOf)));
  const [purch] = await ctx.db.select({ v: sql<string>`coalesce(sum(${apBills.total}), 0)` }).from(apBills)
    .where(and(eq(apBills.companyId, ctx.companyId), eq(apBills.status, "posted"), eq(apBills.docType, "bill"), gte(apBills.billDate, fc.fy.startDate), lte(apBills.billDate, asOf)));
  const pct = (a: ReturnType<typeof D>, b: ReturnType<typeof D>) => (b.isZero() ? null : a.div(b).times(100).toFixed(1));
  return {
    ...fc, asOf,
    revenueYtd: revenue.toFixed(2), revenueMtd: mtd.revenue.total, grossProfitYtd: ytd.grossProfit, netProfitYtd: ytd.profitAfterTax, netProfitMtd: mtd.profitAfterTax,
    expensesYtd: cost.toFixed(2), grossMarginPct: pct(D(ytd.grossProfit), revenue), netMarginPct: pct(D(ytd.profitAfterTax), revenue),
    cash: cash.toFixed(2), ar: ar.toFixed(2), ap: ap.toFixed(2),
    currentRatio: currentLiabs.isZero() ? null : currentAssets.div(currentLiabs).toFixed(2), currentAssets: currentAssets.toFixed(2), currentLiabilities: currentLiabs.toFixed(2),
    // Days sales outstanding / days payables outstanding on gross (tax-inclusive) documents, annualised over the elapsed year.
    dso: D(sales.v).isZero() ? null : ar.div(D(sales.v)).times(days).toFixed(0),
    dpo: D(purch.v).isZero() ? null : ap.div(D(purch.v)).times(days).toFixed(0),
  };
}

/** Money in and out of bank/cash accounts per period, excluding transfers between own accounts. */
export async function monthlyCashFlow(ctx: Ctx, periodIds: number[]) {
  if (!periodIds.length) return [];
  const glIds = (await ctx.db.select({ id: bankAccounts.glAccountId }).from(bankAccounts).where(eq(bankAccounts.companyId, ctx.companyId))).map((b) => b.id);
  if (!glIds.length) return periodIds.map((periodId) => ({ periodId, inflow: "0.00", outflow: "0.00", net: "0.00" }));
  const rows = await ctx.db.select({ periodId: journals.periodId, dr: sql<string>`coalesce(sum(${journalLines.debit}), 0)`, cr: sql<string>`coalesce(sum(${journalLines.credit}), 0)` })
    .from(journalLines).innerJoin(journals, eq(journals.id, journalLines.journalId))
    .where(and(eq(journals.companyId, ctx.companyId), postedFilter(), ne(journals.source, "close"), inArray(journals.periodId, periodIds), inArray(journalLines.accountId, [...new Set(glIds)]),
      or(isNull(journals.sourceDocType), ne(journals.sourceDocType, "bank_transfer"))))
    .groupBy(journals.periodId);
  return periodIds.map((pid) => {
    const r = rows.find((x) => x.periodId === pid);
    const inflow = D(r?.dr ?? 0), outflow = D(r?.cr ?? 0);
    return { periodId: pid, inflow: inflow.toFixed(2), outflow: outflow.toFixed(2), net: inflow.minus(outflow).toFixed(2) };
  });
}

export async function workingCapital(ctx: Ctx, asOf: string) {
  const [ar, ap] = await Promise.all([aging(ctx, "ar", asOf), aging(ctx, "ap", asOf)]);
  const top = (xs: { party: string; total: string }[]) => [...xs].sort((a, b) => D(b.total).cmp(a.total)).slice(0, 6);
  const einv = await ctx.db.select({ status: arInvoices.einvoiceStatus, n: sql<number>`count(*)::int` }).from(arInvoices)
    .where(and(eq(arInvoices.companyId, ctx.companyId), eq(arInvoices.status, "posted"))).groupBy(arInvoices.einvoiceStatus);
  return { ar, ap, topCustomers: top(ar.parties), topVendors: top(ap.parties), einvoice: einv };
}

/** Output vs input tax per period (by tag on the tax accounts) and withholding by section. */
export async function taxTrend(ctx: Ctx, periodIds: number[]) {
  const rows = periodIds.length ? await ctx.db.select({ periodId: journals.periodId, tag: accounts.taxTag, amt: sql<string>`coalesce(sum(${journalLines.credit} - ${journalLines.debit}), 0)` })
    .from(journalLines).innerJoin(journals, eq(journals.id, journalLines.journalId)).innerJoin(accounts, eq(accounts.id, journalLines.accountId))
    .where(and(eq(journals.companyId, ctx.companyId), postedFilter(), ne(journals.source, "close"), inArray(journals.periodId, periodIds),
      inArray(accounts.taxTag, ["st_output", "pst_output", "further_tax", "st_input", "pst_input"]),
      // exclude settlement journals, which move balances to 2130 and would cancel the month out
      or(isNull(journals.sourceDocType), ne(journals.sourceDocType, "st_settlement"))))
    .groupBy(journals.periodId, accounts.taxTag) : [];
  const trend = periodIds.map((pid) => {
    const mine = rows.filter((r) => r.periodId === pid);
    const output = sum(mine.filter((r) => ["st_output", "pst_output", "further_tax"].includes(r.tag ?? "")).map((r) => r.amt));
    const input = sum(mine.filter((r) => ["st_input", "pst_input"].includes(r.tag ?? "")).map((r) => r.amt)).neg();
    return { periodId: pid, output: output.toFixed(2), input: input.toFixed(2), net: output.minus(input).toFixed(2) };
  });
  const wht = await ctx.db.select({
    section: withholdingEntries.section, direction: withholdingEntries.direction,
    total: sql<string>`coalesce(sum(${withholdingEntries.amount}), 0)`,
    outstanding: sql<string>`coalesce(sum(case when ${withholdingEntries.challanNo} is null then ${withholdingEntries.amount} else 0 end), 0)`,
  }).from(withholdingEntries).where(eq(withholdingEntries.companyId, ctx.companyId)).groupBy(withholdingEntries.section, withholdingEntries.direction);
  return { trend, wht };
}

export async function assetAnalytics(ctx: Ctx, periodIds: number[]) {
  const byCat = await ctx.db.select({
    code: assetCategories.code, name: assetCategories.name, n: sql<number>`count(*)::int`,
    cost: sql<string>`coalesce(sum(${fixedAssets.cost}), 0)`, accum: sql<string>`coalesce(sum(${fixedAssets.accumulatedDepr}), 0)`,
  }).from(fixedAssets).innerJoin(assetCategories, eq(assetCategories.id, fixedAssets.categoryId))
    .where(and(eq(fixedAssets.companyId, ctx.companyId), ne(fixedAssets.status, "retired"))).groupBy(assetCategories.code, assetCategories.name);
  const depr = periodIds.length ? await ctx.db.select({ periodId: faDepreciation.periodId, amt: sql<string>`coalesce(sum(${faDepreciation.amount}), 0)` })
    .from(faDepreciation).innerJoin(fixedAssets, eq(fixedAssets.id, faDepreciation.assetId))
    .where(and(eq(fixedAssets.companyId, ctx.companyId), inArray(faDepreciation.periodId, periodIds))).groupBy(faDepreciation.periodId) : [];
  return {
    categories: byCat.map((c) => ({ ...c, nbv: D(c.cost).minus(c.accum).toFixed(2) })),
    monthly: periodIds.map((pid) => ({ periodId: pid, amount: D(depr.find((d) => d.periodId === pid)?.amt ?? 0).toFixed(2) })),
  };
}
