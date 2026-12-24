/** Cash flow statement (IAS 7, indirect), changes in equity (IAS 1), registers, party ledgers and ratios. */
import { and, asc, eq, gte, inArray, lt, lte, sql } from "drizzle-orm";
import { accounts, departments, journalLines, journals, locations, parties } from "@/db/schema";
import type { Ctx } from "./core/context";
import { assert } from "./core/errors";
import { daysBetween, plusDays } from "./core/dates";
import { D, sum, type Decimal } from "./money";
import { postedFilter } from "./gl/journals";
import { incomeStatement, trialBalance } from "./reports";

/**
 * Every ledger movement except cash itself is placed in exactly one line, so the statement always
 * explains the full change in cash; `difference` is shown to prove it.
 */
export async function cashFlow(ctx: Ctx, from: string, to: string) {
  const tb = (await trialBalance(ctx, from, to, { beforeClosing: true, broughtForward: "all" })).lines;
  const isCash = (l: (typeof tb)[number]) => l.category === "Cash and bank";
  /** Effect on cash of the movement in these accounts: credits are inflows, debits outflows. */
  const mv = (f: (l: (typeof tb)[number]) => boolean) => sum(tb.filter((l) => !isCash(l) && f(l)).map((l) => D(l.periodCr).minus(l.periodDr)));
  const c = (...codes: string[]) => (l: { code: string }) => codes.includes(l.code);
  const PL = ["revenue", "cost_of_sales", "operating_expense", "other", "income_tax"];

  const pbt = mv((l) => PL.includes(l.class) && l.class !== "income_tax");
  const depr = mv(c("6400", "6410", "6420")).neg(), disposal = mv(c("7030", "7130")).neg(), finance = mv(c("7100")).neg(), interestIncome = mv(c("7000")).neg(), badDebt = mv(c("6330")).neg(), fx = mv(c("7020", "7120")).neg();
  const INCOME_TAX = ["1240", "1250", "1260", "1270", "1280", "2190", "2520"], FIN = ["2400", "2410", "2500", "2530"], LEASE = ["2510", "2420"];
  const wc = (cat: string, except: string[] = []) => mv((l) => (l.class === "asset" || l.class === "liability") && l.category === cat && !except.includes(l.code));
  const receivables = wc("Receivables", ["1140"]).minus(badDebt), otherRecv = mv(c("1140")).minus(interestIncome);
  const inventory = wc("Inventory"), prepayments = wc("Prepayments"), payables = wc("Payables").plus(wc("Payroll liabilities")), taxes = wc("Tax assets", INCOME_TAX).plus(wc("Tax liabilities", INCOME_TAX)), system = mv((l) => l.class === "system");
  const beforeWc = pbt.plus(depr).plus(disposal).plus(finance).plus(interestIncome).plus(badDebt).plus(fx);
  const interestPaid = finance.neg().plus(mv(c("2430")));
  const taxPaid = mv((l) => l.class === "income_tax").plus(mv((l) => INCOME_TAX.includes(l.code)));
  // Right-of-use assets are financed by the lease itself, so their additions are netted against the liability.
  const rouDepr = mv(c("1670"));
  const ppe = mv((l) => l.code >= "1500" && l.code < "1700" && !["1590", "1670"].includes(l.code)).minus(depr.minus(rouDepr)).minus(disposal);
  const investments = mv(c("1700", "1710")), leases = mv((l) => LEASE.includes(l.code)).plus(mv(c("1590")));
  const loans = mv((l) => FIN.includes(l.code)), equity = mv((l) => l.class === "equity" && l.code !== "3060"), dividends = mv(c("3060"));
  type Row = { label: string; amount: string };
  const rows = (xs: [string, Decimal][]): Row[] => xs.filter(([, v]) => !v.isZero()).map(([label, v]) => ({ label, amount: v.toFixed(2) }));
  const operating = rows([["Profit before tax", pbt], ["Depreciation, amortization and impairment", depr], ["(Gain) or loss on disposal of assets", disposal], ["Finance cost", finance], ["Interest income", interestIncome], ["Bad debt expense", badDebt], ["Unrealized exchange differences", fx]]);
  const working = rows([["Trade and other receivables", receivables], ["Inventory", inventory], ["Prepayments and deposits", prepayments], ["Payables and accruals", payables], ["Sales and withholding taxes", taxes], ["Clearing accounts", system]]);
  const cashOps = beforeWc.plus(receivables).plus(inventory).plus(prepayments).plus(payables).plus(taxes).plus(system);
  const paid = rows([["Interest paid", interestPaid], ["Interest received and other receivables", otherRecv], ["Income tax paid", taxPaid]]);
  const netOps = cashOps.plus(interestPaid).plus(otherRecv).plus(taxPaid);
  const investing = rows([["Purchase of fixed assets, net of sale proceeds", ppe], ["Deposits and investments, net", investments]]), netInv = ppe.plus(investments);
  const financing = rows([["Loans received, net of repayments", loans], ["Lease payments, principal", leases], ["Share capital and owners' funds", equity], ["Dividends paid", dividends]]), netFin = loans.plus(leases).plus(equity).plus(dividends);
  const fxOnCash = fx.neg(), net = netOps.plus(netInv).plus(netFin).plus(fxOnCash);
  const cash = tb.filter(isCash), opening = sum(cash.map((l) => l.opening)), closing = sum(cash.map((l) => l.closing));
  return {
    operating, working, paid, investing, financing, beforeWorkingCapital: beforeWc.toFixed(2), cashFromOperations: cashOps.toFixed(2), netOperating: netOps.toFixed(2), netInvesting: netInv.toFixed(2), netFinancing: netFin.toFixed(2),
    fxOnCash: fxOnCash.toFixed(2), net: net.toFixed(2), opening: opening.toFixed(2), closing: closing.toFixed(2), difference: closing.minus(opening).minus(net).toFixed(2), balances: cash.map((l) => ({ code: l.code, name: l.name, amount: l.closing })),
  };
}

/** Each equity account across the period, with profit for the period in its own column. */
export async function changesInEquity(ctx: Ctx, from: string, to: string) {
  const tb = (await trialBalance(ctx, from, to, { beforeClosing: true, broughtForward: "balance_sheet" })).lines, PL = ["revenue", "cost_of_sales", "operating_expense", "other", "income_tax"];
  const closed = (await trialBalance(ctx, from, to, { broughtForward: "balance_sheet" })).lines; // with closing entries: opening retained earnings of years already closed
  const profit = D((await incomeStatement(ctx, from, to)).profitAfterTax);
  // Profit of earlier years not yet moved by a year-end close still belongs in opening retained earnings.
  const earlier = sum(closed.filter((l) => PL.includes(l.class)).map((l) => D(l.opening).neg()));
  const codes = [...new Set([...tb, ...closed].filter((l) => l.class === "equity" || l.code === "3040" || l.code === "9040").map((l) => l.code).concat("3040"))].sort();
  const rows = codes.map((code) => {
    const a = tb.find((l) => l.code === code), b = closed.find((l) => l.code === code), re = code === "3040";
    const opening = D(b?.opening).neg().plus(re ? earlier : 0), movement = D(a?.periodCr).minus(a?.periodDr ?? 0), p = re ? profit : D(0);
    return { code, name: a?.name ?? b?.name ?? "Retained earnings (unappropriated profit)", opening: opening.toFixed(2), profit: p.toFixed(2), movement: movement.toFixed(2), closing: opening.plus(p).plus(movement).toFixed(2) };
  }).filter((r) => [r.opening, r.profit, r.movement].some((v) => !D(v).isZero()));
  const t = (k: "opening" | "profit" | "movement" | "closing") => sum(rows.map((r) => r[k])).toFixed(2);
  return { rows, totals: { opening: t("opening"), profit: t("profit"), movement: t("movement"), closing: t("closing") } };
}

export const REGISTERS = {
  journal: "Journal register", detail: "General ledger detail", bank: "Bank and cash book", customer: "Customer ledger", supplier: "Supplier ledger",
} as const;
export type RegisterKind = keyof typeof REGISTERS;
export const REGISTER_LIMIT = 2000;

/** Posted ledger lines for a register. Bank books and party ledgers carry an opening and running balance. */
export async function register(ctx: Ctx, kind: RegisterKind, f: { from: string; to: string; accountId?: number | null; partyId?: number | null; limit?: number }) {
  const running = kind !== "journal" && !(kind === "detail" && !f.accountId);
  if (kind === "customer" || kind === "supplier") assert(f.partyId, `Choose a ${kind}.`);
  if (kind === "bank") assert(f.accountId, "Choose a bank or cash account.");
  // A customer's ledger is their receivable and any advance they paid; a supplier's is their payable and advances given.
  const party = kind === "customer" ? ["1100", "2030"] : kind === "supplier" ? ["2010", "1120"] : null;
  const base = [eq(journals.companyId, ctx.companyId), postedFilter(), f.accountId ? eq(journalLines.accountId, f.accountId) : undefined, party ? and(eq(journalLines.partyId, f.partyId!), inArray(accounts.code, party)) : undefined];
  const [o] = running ? await ctx.db.select({ b: sql<string>`coalesce(sum(${journalLines.debit} - ${journalLines.credit}), 0)` }).from(journalLines).innerJoin(journals, eq(journals.id, journalLines.journalId)).innerJoin(accounts, eq(accounts.id, journalLines.accountId)).where(and(...base, lt(journals.journalDate, f.from))) : [{ b: "0" }];
  const q = ctx.db.select({ journalId: journals.id, number: journals.number, date: journals.journalDate, source: journals.source, docNo: journals.sourceDocNo, journal: journals.description, line: journalLines.description, code: accounts.code, account: accounts.name, party: parties.legalName, department: departments.code, location: locations.code, debit: journalLines.debit, credit: journalLines.credit })
    .from(journalLines).innerJoin(journals, eq(journals.id, journalLines.journalId)).innerJoin(accounts, eq(accounts.id, journalLines.accountId)).leftJoin(parties, eq(parties.id, journalLines.partyId)).leftJoin(departments, eq(departments.id, journalLines.departmentId)).leftJoin(locations, eq(locations.id, journalLines.locationId))
    .where(and(...base, gte(journals.journalDate, f.from), lte(journals.journalDate, f.to))).orderBy(asc(journals.journalDate), asc(journals.id), asc(journalLines.lineNo));
  const limit = f.limit ?? REGISTER_LIMIT, got = await q.limit(limit + 1), rows = got.slice(0, limit);
  let bal = D(o.b);
  const lines = rows.map((r) => { bal = bal.plus(r.debit).minus(r.credit); return { ...r, balance: running ? bal.toFixed(2) : null }; });
  return { running, opening: D(o.b).toFixed(2), closing: bal.toFixed(2), lines, truncated: got.length > limit, debit: sum(rows.map((r) => r.debit)).toFixed(2), credit: sum(rows.map((r) => r.credit)).toFixed(2) };
}

/** Profit or loss side by side for each location or department (IFRS 8 segment view). */
export async function segmentReport(ctx: Ctx, from: string, to: string, by: "location" | "department") {
  const segs = by === "location" ? await ctx.db.select({ id: locations.id, name: locations.name }).from(locations).where(eq(locations.companyId, ctx.companyId)) : await ctx.db.select({ id: departments.id, name: departments.name }).from(departments).where(eq(departments.companyId, ctx.companyId));
  const KEYS = ["revenue", "cos", "grossProfit", "opex", "operatingProfit", "other", "tax", "profitAfterTax"] as const, LABEL = { revenue: "Revenue", cos: "Cost of sales", grossProfit: "Gross profit", opex: "Operating expenses", operatingProfit: "Operating profit", other: "Other income and expenses", tax: "Taxation", profitAfterTax: "Profit after tax" };
  const pick = (s: Awaited<ReturnType<typeof incomeStatement>>) => KEYS.map((k) => { const v = s[k]; return D(typeof v === "string" ? v : v.total); });
  const total = pick(await incomeStatement(ctx, from, to)), cols: { name: string; v: Decimal[] }[] = [];
  for (const s of segs) cols.push({ name: s.name, v: pick(await incomeStatement(ctx, from, to, by === "location" ? { locationId: s.id } : { departmentId: s.id })) });
  cols.push({ name: "Not assigned", v: total.map((t, i) => t.minus(sum(cols.map((c) => c.v[i])))) });
  const used = cols.filter((c) => c.v.some((x) => !x.isZero()));
  return { columns: used.map((c) => c.name), rows: KEYS.map((k, i) => ({ key: k, label: LABEL[k], values: used.map((c) => c.v[i].toFixed(2)), total: total[i].toFixed(2) })) };
}

/** Financial ratios from the statements. Null when the figure they divide by is zero. */
export async function ratios(ctx: Ctx, from: string, to: string) {
  const tb = (await trialBalance(ctx, "1900-01-01", to)).lines, is = await incomeStatement(ctx, from, to), days = daysBetween(from, plusDays(to, 1));
  const cat = (...cs: string[]) => sum(tb.filter((l) => cs.includes(l.category) && (l.class === "asset" || l.class === "liability")).map((l) => l.closing));
  const cls = (c: string) => sum(tb.filter((l) => l.class === c).map((l) => l.closing)), code = (...cs: string[]) => sum(tb.filter((l) => cs.includes(l.code)).map((l) => l.closing));
  const ca = cat("Cash and bank", "Receivables", "Inventory", "Prepayments", "Tax assets"), cl = cat("Payables", "Payroll liabilities", "Short-term financing", "Tax liabilities").neg();
  const inv = cat("Inventory"), cash = cat("Cash and bank"), assets = cls("asset"), liab = cls("liability").neg(), equity = assets.minus(liab), debt = code("2400", "2410", "2420", "2500", "2510").neg();
  const rev = D(is.revenue.total), cos = D(is.cos.total), pat = D(is.profitAfterTax), fin = D(is.other.lines.find((l) => l.code === "7100")?.amount).neg(), ebit = D(is.profitBeforeTax).plus(fin);
  const depr = sum(is.opex.lines.filter((l) => ["6400", "6410", "6420"].includes(l.code)).map((l) => l.amount)), recv = code("1100", "1110"), pay = code("2010").neg(), cost = cos.plus(is.opex.total);
  const div = (a: Decimal, b: Decimal, m = 1) => (b.isZero() ? null : a.div(b).times(m).toFixed(m === 1 ? 2 : 1)), year = D(365).div(Math.max(days, 1));
  const R = (label: string, value: string | null, unit: "x" | "%" | "days" | "Rs", how: string) => ({ label, value, unit, how });
  return [
    { title: "Liquidity", rows: [R("Current ratio", div(ca, cl), "x", "Current assets ÷ current liabilities"), R("Quick ratio", div(ca.minus(inv), cl), "x", "Current assets without inventory ÷ current liabilities"), R("Cash ratio", div(cash, cl), "x", "Cash and bank ÷ current liabilities"), R("Working capital", ca.minus(cl).toFixed(2), "Rs", "Current assets less current liabilities")] },
    { title: "Profitability", rows: [R("Gross margin", div(D(is.grossProfit), rev, 100), "%", "Gross profit ÷ revenue"), R("Operating margin", div(D(is.operatingProfit), rev, 100), "%", "Operating profit ÷ revenue"), R("EBITDA", ebit.plus(depr).toFixed(2), "Rs", "Profit before interest, tax, depreciation and amortization"), R("Net margin", div(pat, rev, 100), "%", "Profit after tax ÷ revenue"), R("Return on assets, yearly", div(pat.times(year), assets, 100), "%", "Profit after tax for a full year ÷ closing assets"), R("Return on equity, yearly", div(pat.times(year), equity, 100), "%", "Profit after tax for a full year ÷ closing equity")] },
    { title: "Efficiency", rows: [R("Days to collect (DSO)", div(recv, rev, days), "days", "Net receivables ÷ revenue × days in the period"), R("Days to pay (DPO)", div(pay, cost, days), "days", "Trade payables ÷ costs × days in the period"), R("Days of stock (DIO)", div(inv, cos, days), "days", "Inventory ÷ cost of sales × days in the period"), R("Asset turnover, yearly", div(rev.times(year), assets), "x", "Revenue for a full year ÷ closing assets")] },
    { title: "Borrowing", rows: [R("Debt to equity", div(debt, equity), "x", "Loans and leases ÷ equity"), R("Liabilities to assets", div(liab, assets, 100), "%", "Total liabilities ÷ total assets"), R("Interest cover", div(ebit, fin), "x", "Profit before interest and tax ÷ finance cost")] },
  ];
}
