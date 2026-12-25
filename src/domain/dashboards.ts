/**
 * Dashboards people make themselves, and the ready-made ones to start from. Which figures exist and what they connect to
 * is in src/lib/board-fields.ts; this file works them out from posted entries and documents, so they agree with the
 * statements, and keeps the saved dashboards.
 */
import { and, asc, eq, gte, inArray, isNull, lte, ne, or, sql, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";
import {
  accounts, apBills, arInvoiceLines, arInvoices, bankAccounts, budgetLines, budgets, dashboards, departments, items, journalLines, journals, locations, parties, periods, projects,
  userResponsibilities, users,
} from "@/db/schema";
import { FIGURES, FILTERS, SPLITS, cleanBoard, isBalance, isTime, showValue, titleOf, usesBudget, type BoardDef, type Filters, type Period, type Split, type Unit, type Widget } from "@/lib/board-fields";
import { DASHBOARD_ROLES } from "@/lib/responsibilities";
import type { Tx } from "@/db/client";
import type { Ctx } from "./core/context";
import { DomainError, assert } from "./core/errors";
import { audit } from "./core/audit";
import { addMonths, daysBetween, monthEnd, plusDays } from "./core/dates";
import { inTx } from "./core/tx";
import { fiscalContext } from "./analytics";
import { postedFilter } from "./gl/journals";
import { D, sum, type Decimal } from "./money";
import { aging } from "./reports";

type Range = { from: string; to: string };
type Bin = Range & { label: string };
type Cells = Map<string, Decimal>;
const NO_FILTER: Filters = { departmentId: null, locationId: null, projectId: null };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthsBetween = (a: string, b: string) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7));
const name = (d: string) => MONTHS[Number(d.slice(5, 7)) - 1], yy = (d: string) => d.slice(2, 4);
const day = (d: string) => `${Number(d.slice(8))} ${name(d)} ${d.slice(0, 4)}`;

/** The dates a period covers. Quarters follow the fiscal year; a chart by quarter shows whole quarters. */
export function rangeOf(period: Period, fyStart: string, periodStart: string, periodEnd: string, by: Split = "none"): Range {
  const inQuarter = monthsBetween(fyStart, periodStart) % 3;
  if (period === "month") return { from: periodStart, to: periodEnd };
  if (period === "quarter") return { from: addMonths(periodStart, -inQuarter), to: periodEnd };
  if (period === "last12") return { from: addMonths(periodStart, by === "quarter" ? -inQuarter - 9 : -11), to: periodEnd };
  if (period === "lastYear") return { from: addMonths(fyStart, -12), to: plusDays(fyStart, -1) };
  return { from: fyStart, to: periodEnd };
}
const back = (r: Range, n: number): Range => ({ from: addMonths(r.from, -n), to: monthEnd(addMonths(r.to.slice(0, 8) + "01", -n)) });
export function binsOf(r: Range, by: Split, fyStart: string): Bin[] {
  const out: Bin[] = [];
  for (let from = r.from; from <= r.to;) {
    const step = by === "quarter" ? 3 - (((monthsBetween(fyStart, from) % 3) + 3) % 3) : 1, end = monthEnd(addMonths(from, step - 1)), to = end < r.to ? end : r.to;
    out.push({ from, to, label: step === 1 ? `${name(from)} ${yy(from)}` : `${name(from)}–${name(to)} ${yy(to)}` }); from = addMonths(from, step);
  }
  return out;
}

const PROFIT = ["revenue", "cost_of_sales", "operating_expense", "other", "income_tax"] as const;
const CURRENT_ASSETS = ["Cash and bank", "Receivables", "Inventory", "Prepayments", "Tax assets"], CURRENT_LIABILITIES = ["Payables", "Payroll liabilities", "Short-term financing", "Tax liabilities"];
type Acc = { cls: string; category: string; code: string };
/** Ledger figures: which accounts they add up, and 1 for debit figures or -1 for credit ones. */
const FLOWS: Record<string, [1 | -1, (a: Acc) => boolean]> = {
  revenue: [-1, (a) => a.cls === "revenue"], costOfSales: [1, (a) => a.cls === "cost_of_sales"], operatingExpenses: [1, (a) => a.cls === "operating_expense"], otherIncome: [-1, (a) => a.cls === "other"], incomeTax: [1, (a) => a.cls === "income_tax"],
  staffCosts: [1, (a) => a.category === "Staff costs"], financeCosts: [1, (a) => a.code === "7100"], nonCash: [1, (a) => a.category === "Non-cash charges"],
};
const BALANCE: Record<string, [1 | -1, (a: Acc) => boolean]> = {
  cash: [1, (a) => a.category === "Cash and bank"], receivables: [1, (a) => a.code === "1100"], payables: [-1, (a) => a.code === "2010"], inventory: [1, (a) => a.cls === "asset" && a.category === "Inventory"],
  currentAssets: [1, (a) => a.cls === "asset" && CURRENT_ASSETS.includes(a.category)], currentLiabilities: [-1, (a) => a.cls === "liability" && CURRENT_LIABILITIES.includes(a.category)],
  borrowings: [-1, (a) => a.cls === "liability" && (a.category === "Short-term financing" || a.code === "2500" || a.code === "2510")], totalAssets: [1, (a) => a.cls === "asset"], totalLiabilities: [-1, (a) => a.cls === "liability"],
};
const AGES: Record<string, string> = { current: "Not due yet", "1-30": "1 to 30 days late", "31-60": "31 to 60 days late", "61-90": "61 to 90 days late", "90+": "More than 90 days late" };
const month = (c: PgColumn) => sql<string>`to_char(${c}::date, 'YYYY-MM')`, text = (c: PgColumn) => sql<string>`coalesce(${c}::text, '')`, TOTAL = sql<string>`''`;

/** Works figures out, asking the database once for each thing however many charts use it. */
function engine(ctx: Ctx, fyStart: string) {
  const asked = new Map<string, Promise<unknown>>();
  const once = <T,>(key: unknown[], f: () => Promise<T>): Promise<T> => { const k = JSON.stringify(key); if (!asked.has(k)) asked.set(k, f()); return asked.get(k) as Promise<T>; };
  const sqlBy = (by: Split, date: PgColumn, seg: Partial<Record<Split, PgColumn>>): SQL<string> => (isTime(by) ? month(date) : seg[by] ? text(seg[by]) : TOTAL);

  const flow = (by: Split, r: Range, f: Filters) => once(["flow", by, r, f], () => ctx.db.select({ k: sqlBy(by, journals.journalDate, { department: journalLines.departmentId, location: journalLines.locationId, project: journalLines.projectId }).as("k"), cls: accounts.class, category: accounts.category, code: accounts.code, id: accounts.id, v: sql<string>`sum(${journalLines.debit} - ${journalLines.credit})` })
    .from(journalLines).innerJoin(journals, eq(journals.id, journalLines.journalId)).innerJoin(accounts, eq(accounts.id, journalLines.accountId))
    .where(and(eq(journals.companyId, ctx.companyId), postedFilter(), ne(journals.source, "close"), inArray(accounts.class, [...PROFIT]), gte(journals.journalDate, r.from), lte(journals.journalDate, r.to),
      f.departmentId ? eq(journalLines.departmentId, f.departmentId) : undefined, f.locationId ? eq(journalLines.locationId, f.locationId) : undefined, f.projectId ? eq(journalLines.projectId, f.projectId) : undefined))
    .groupBy(sql`k`, accounts.id));
  const balances = (to: string) => once(["balance", to], () => ctx.db.select({ k: month(journals.journalDate).as("k"), cls: accounts.class, category: accounts.category, code: accounts.code, id: accounts.id, v: sql<string>`sum(${journalLines.debit} - ${journalLines.credit})` })
    .from(journalLines).innerJoin(journals, eq(journals.id, journalLines.journalId)).innerJoin(accounts, eq(accounts.id, journalLines.accountId))
    .where(and(eq(journals.companyId, ctx.companyId), postedFilter(), inArray(accounts.class, ["asset", "liability"]), lte(journals.journalDate, to))).groupBy(sql`k`, accounts.id));
  const cashMoves = (r: Range) => once(["cash", r], async () => {
    const gl = [...new Set((await ctx.db.select({ id: bankAccounts.glAccountId }).from(bankAccounts).where(eq(bankAccounts.companyId, ctx.companyId))).map((b) => b.id))]; if (!gl.length) return [];
    return ctx.db.select({ k: month(journals.journalDate).as("k"), dr: sql<string>`sum(${journalLines.debit})`, cr: sql<string>`sum(${journalLines.credit})` }).from(journalLines).innerJoin(journals, eq(journals.id, journalLines.journalId))
      .where(and(eq(journals.companyId, ctx.companyId), postedFilter(), ne(journals.source, "close"), gte(journals.journalDate, r.from), lte(journals.journalDate, r.to), inArray(journalLines.accountId, gl), or(isNull(journals.sourceDocType), ne(journals.sourceDocType, "bank_transfer")))).groupBy(sql`k`);
  });
  const invoiced = (by: Split, r: Range, f: Filters) => once(["sales", by, r, f], async () => {
    const where = and(eq(arInvoices.companyId, ctx.companyId), eq(arInvoices.status, "posted"), gte(arInvoices.invoiceDate, r.from), lte(arInvoices.invoiceDate, r.to), f.departmentId ? eq(arInvoices.departmentId, f.departmentId) : undefined, f.locationId ? eq(arInvoices.locationId, f.locationId) : undefined, f.projectId ? eq(arInvoices.projectId, f.projectId) : undefined);
    const net = (c: PgColumn) => sql<string>`sum(case when ${arInvoices.docType} = 'credit_note' then -${c} else ${c} end)`;
    if (by === "item") return ctx.db.select({ k: text(arInvoiceLines.itemId).as("k"), v: net(arInvoiceLines.amount) }).from(arInvoiceLines).innerJoin(arInvoices, eq(arInvoices.id, arInvoiceLines.invoiceId)).where(where).groupBy(sql`k`);
    return ctx.db.select({ k: sqlBy(by, arInvoices.invoiceDate, { department: arInvoices.departmentId, location: arInvoices.locationId, project: arInvoices.projectId, customer: arInvoices.customerId }).as("k"), v: net(arInvoices.subtotal) }).from(arInvoices).where(where).groupBy(sql`k`);
  });
  const billed = (by: Split, r: Range, f: Filters) => once(["bills", by, r, f], () => ctx.db.select({ k: sqlBy(by, apBills.billDate, { department: apBills.departmentId, location: apBills.locationId, project: apBills.projectId, supplier: apBills.vendorId }).as("k"), v: sql<string>`sum(case when ${apBills.docType} = 'debit_note' then -${apBills.subtotal} else ${apBills.subtotal} end)` }).from(apBills)
    .where(and(eq(apBills.companyId, ctx.companyId), eq(apBills.status, "posted"), gte(apBills.billDate, r.from), lte(apBills.billDate, r.to), f.departmentId ? eq(apBills.departmentId, f.departmentId) : undefined, f.locationId ? eq(apBills.locationId, f.locationId) : undefined, f.projectId ? eq(apBills.projectId, f.projectId) : undefined)).groupBy(sql`k`));
  const withTax = (side: "ar" | "ap", r: Range) => once(["tax", side, r], async () => D((side === "ar"
    ? await ctx.db.select({ v: sql<string>`sum(${arInvoices.total})` }).from(arInvoices).where(and(eq(arInvoices.companyId, ctx.companyId), eq(arInvoices.status, "posted"), eq(arInvoices.docType, "invoice"), gte(arInvoices.invoiceDate, r.from), lte(arInvoices.invoiceDate, r.to)))
    : await ctx.db.select({ v: sql<string>`sum(${apBills.total})` }).from(apBills).where(and(eq(apBills.companyId, ctx.companyId), eq(apBills.status, "posted"), eq(apBills.docType, "bill"), gte(apBills.billDate, r.from), lte(apBills.billDate, r.to))))[0]?.v));
  const approved = (r: Range) => and(eq(budgets.companyId, ctx.companyId), eq(budgets.status, "approved"), eq(budgets.scenario, "base"), gte(periods.startDate, r.from), lte(periods.startDate, r.to));
  const budgeted = (by: Split, r: Range, f: Filters) => once(["budget", by, r, f], () => ctx.db.select({ k: sqlBy(by, periods.startDate, { department: budgetLines.departmentId }).as("k"), cls: accounts.class, category: accounts.category, id: accounts.id, v: sql<string>`sum(${budgetLines.amount})` })
    .from(budgetLines).innerJoin(budgets, eq(budgets.id, budgetLines.budgetId)).innerJoin(periods, eq(periods.id, budgetLines.periodId)).innerJoin(accounts, eq(accounts.id, budgetLines.accountId))
    .where(and(approved(r), f.departmentId ? eq(budgetLines.departmentId, f.departmentId) : undefined)).groupBy(sql`k`, accounts.id));
  const hasBudget = (r: Range) => once(["hasBudget", r], async () => (await ctx.db.select({ id: budgetLines.id }).from(budgetLines).innerJoin(budgets, eq(budgets.id, budgetLines.budgetId)).innerJoin(periods, eq(periods.id, budgetLines.periodId)).where(approved(r)).limit(1)).length > 0);
  const open = (side: "ar" | "ap", to: string) => once(["open", side, to], () => aging(ctx, side, to));

  /** Months go to the column they fall in; anything else keeps its own key. */
  function gather(by: Split, bins: Bin[], rows: { k: string; v: Decimal }[]): Cells {
    const out: Cells = new Map(isTime(by) ? bins.map((_, i) => [String(i), D(0)]) : by === "none" ? [["", D(0)]] : []);
    for (const r of rows) { const k = isTime(by) ? String(bins.findIndex((b) => r.k >= b.from.slice(0, 7) && r.k <= b.to.slice(0, 7))) : r.k; if (k !== "-1") out.set(k, (out.get(k) ?? D(0)).plus(r.v)); }
    return out;
  }
  async function base(key: string, by: Split, r: Range, bins: Bin[], f: Filters): Promise<Cells> {
    const keyed = (x: { k: string; id: number; category: string }) => (by === "account" ? String(x.id) : by === "category" ? x.category : x.k), sub = by === "account" || by === "category" ? "none" : by;
    if (FLOWS[key]) { const [sign, is] = FLOWS[key]; return gather(by, bins, (await flow(sub, r, f)).filter(is).map((x) => ({ k: keyed(x), v: D(x.v).times(sign) }))); }
    if (BALANCE[key]) {
      const [sign, is] = BALANCE[key], rows = (await balances(r.to)).filter(is).map((x) => ({ ...x, v: D(x.v).times(sign) }));
      if (isTime(by)) return new Map(bins.map((b, i) => [String(i), sum(rows.filter((x) => x.k <= b.to.slice(0, 7)).map((x) => x.v))]));
      return gather(by, bins, rows.map((x) => ({ k: by === "none" ? "" : keyed(x), v: x.v })));
    }
    if (key === "cashIn" || key === "cashOut") return gather(by, bins, (await cashMoves(r)).map((x) => ({ k: by === "none" ? "" : x.k, v: D(key === "cashIn" ? x.dr : x.cr) })));
    if (key === "sales") return gather(by, bins, (await invoiced(by, r, f)).map((x) => ({ k: x.k, v: D(x.v) })));
    if (key === "purchases") return gather(by, bins, (await billed(by, r, f)).map((x) => ({ k: x.k, v: D(x.v) })));
    if (key === "salesTotal" || key === "billsTotal") return new Map([["", await withTax(key === "salesTotal" ? "ar" : "ap", r)]]);
    if (key === "budgetRevenue" || key === "budgetExpenses") return gather(by, bins, (await budgeted(sub, r, f)).filter((x) => (key === "budgetRevenue" ? x.cls === "revenue" : x.cls === "cost_of_sales" || x.cls === "operating_expense")).map((x) => ({ k: keyed(x), v: D(x.v) })));
    if (["owedToUs", "lateToUs", "owedByUs", "lateByUs"].includes(key)) return gather(by, bins, (await open(key.endsWith("ToUs") ? "ar" : "ap", r.to)).items.filter((x) => key.startsWith("owed") || x.daysOverdue > 0).map((x) => ({ k: by === "none" ? "" : by === "age" ? x.bucket : String(x.partyId), v: D(x.open) })));
    throw new Error(`No way to work out ${key}`);
  }
  async function figure(key: string, by: Split, r: Range, bins: Bin[], f: Filters): Promise<Map<string, Decimal | null>> {
    const fig = FIGURES[key]; if (!fig.calc) return base(key, by, r, bins, f);
    const parts = await Promise.all(fig.from!.map((k) => figure(k, by, r, bins, f))), keys = [...new Set(parts.flatMap((p) => [...p.keys()]))], days = daysBetween(r.from, r.to) + 1;
    return new Map(keys.map((k) => [k, fig.calc!(Object.fromEntries(fig.from!.map((n, i) => [n, parts[i].get(k) ?? D(0)])), days)]));
  }
  const names = (by: Split) => once(["names", by], async (): Promise<Map<string, string>> => {
    const co = ctx.companyId, list = (rows: { id: number; code?: string; name: string }[]) => new Map(rows.map((x) => [String(x.id), x.code ? `${x.code} · ${x.name}` : x.name]));
    if (by === "department") return list(await ctx.db.select({ id: departments.id, name: departments.name }).from(departments).where(eq(departments.companyId, co)));
    if (by === "location") return list(await ctx.db.select({ id: locations.id, name: locations.name }).from(locations).where(eq(locations.companyId, co)));
    if (by === "project") return list(await ctx.db.select({ id: projects.id, name: projects.name }).from(projects).where(eq(projects.companyId, co)));
    if (by === "customer" || by === "supplier") return list(await ctx.db.select({ id: parties.id, name: parties.legalName }).from(parties).where(eq(parties.companyId, co)));
    if (by === "account") return list(await ctx.db.select({ id: accounts.id, code: accounts.code, name: accounts.name }).from(accounts).where(eq(accounts.companyId, co)));
    if (by === "item") return list(await ctx.db.select({ id: items.id, name: items.name }).from(items).where(eq(items.companyId, co)));
    return new Map(Object.entries(AGES));
  });
  return { figure, names, hasBudget, fyStart };
}

export type WidgetResult = {
  title: string; unit: Unit; dates: string; figures: string[]; labels: string[]; /** One list of values for each figure. */ values: (string | null)[][]; totals: (string | null)[] | null;
  change: { text: string; was: string; tone: "good" | "bad" | "flat" } | null; notes: string[];
};
const out = (v: Decimal | null | undefined, unit: Unit) => (v ? v.toFixed(unit === "money" ? 2 : 4) : null);

async function runWidget(e: ReturnType<typeof engine>, w: Widget, def: Pick<BoardDef, "period" | "filters">, p: { startDate: string; endDate: string }): Promise<WidgetResult> {
  const unit = FIGURES[w.figures[0]].unit, period = w.period === "board" ? def.period : w.period, r = rangeOf(period, e.fyStart, p.startDate, p.endDate, w.by), bins = isTime(w.by) ? binsOf(r, w.by, e.fyStart) : [], notes: string[] = [];
  // A filter is used only when every figure here connects to it: half-filtered figures would mislead.
  const f = { ...NO_FILTER }; for (const [k, split] of FILTERS) if (def.filters[k]) { if (w.figures.every((x) => FIGURES[x].by.includes(split))) f[k] = def.filters[k]; else notes.push(`Whole company: not kept by ${split}.`); }
  if (w.figures.some(usesBudget) && !(await e.hasBudget(r))) notes.push("There is no approved budget for these dates.");
  const cells = await Promise.all(w.figures.map((k) => e.figure(k, w.by, r, bins, f))), balance = w.figures.every(isBalance) || w.figures.every((x) => FIGURES[x].by.includes("age"));
  const base = { title: titleOf(w), unit, dates: balance && !isTime(w.by) ? `At ${day(r.to)}` : `${day(r.from)} to ${day(r.to)}`, figures: w.figures.map((k) => FIGURES[k].label), change: null, notes };
  if (w.by === "none") {
    const now = cells[0].get("") ?? null; let change: WidgetResult["change"] = null;
    if (w.compare !== "none") {
      const n = w.compare === "year" ? 12 : { month: 1, quarter: 3, ytd: 12, last12: 12, lastYear: 12 }[period], then = back(r, n), old = (await e.figure(w.figures[0], "none", then, [], f)).get("") ?? null;
      if (now === null || old === null || (old.isZero() && !now.isZero())) change = { text: "No earlier figures to compare", was: `${day(then.from)} to ${day(then.to)}`, tone: "flat" };
      else {
        if (new Date().toISOString().slice(0, 10) < r.to && !balance) notes.push(`Not over yet: runs to ${day(r.to)}.`);
        const diff = now.minus(old), good = FIGURES[w.figures[0]].good, tone = diff.isZero() || !good ? "flat" : diff.isPositive() === good > 0 ? "good" : "bad", sign = diff.isZero() ? "" : diff.isPositive() ? "+" : "−", a = diff.abs();
        const text = diff.isZero() ? "No change" : unit === "money" ? (old.isNegative() ? `${sign}${showValue(a.toFixed(2))}` : `${sign}${a.div(old).times(100).toFixed(1)}%`) : unit === "percent" ? `${sign}${a.toFixed(1)} points` : `${sign}${showValue(a.toFixed(4), unit)}`;
        change = { text: `${text} from ${w.compare === "year" || n === 12 ? "a year before" : `the ${period} before`}`, was: `${day(then.from)} to ${day(then.to)}: ${showValue(old.toFixed(4), unit)}`, tone };
      }
    }
    return { ...base, labels: ["Total"], values: [[out(now, unit)]], totals: null, change };
  }
  // Balances of different months cannot be added up, so those columns have no total.
  const totals = await Promise.all(w.figures.map(async (k) => (isTime(w.by) && isBalance(k) ? null : out((await e.figure(k, "none", r, [], f)).get(""), unit))));
  if (isTime(w.by)) return { ...base, labels: bins.map((b) => b.label), values: cells.map((c) => bins.map((_, i) => out(c.get(String(i)), unit))), totals };
  const names = await e.names(w.by), ages = Object.keys(AGES);
  let keys = [...new Set(cells.flatMap((c) => [...c.keys()]))].filter((k) => cells.some((c) => { const v = c.get(k); return v && !v.toDecimalPlaces(2).isZero(); }));
  keys.sort((a, b) => (w.by === "age" ? ages.indexOf(a) - ages.indexOf(b) : (cells.map((c) => D(c.get(b)).cmp(D(c.get(a)))).find((x) => x !== 0) ?? 0) || (names.get(a) ?? a).localeCompare(names.get(b) ?? b)));
  const rest = w.by === "age" ? 0 : Math.max(0, keys.length - w.top), all = keys.length; if (rest) keys = keys.slice(0, w.top);
  const labels = keys.map((k) => names.get(k) ?? (k || `No ${SPLITS[w.by].toLowerCase()}`)), values = cells.map((c) => keys.map((k) => out(c.get(k), unit)));
  if (rest && unit === "money") { labels.push(`Everything else (${rest})`); values.forEach((v, i) => v.push(D(totals[i]).minus(sum(v)).toFixed(2))); } else if (rest) notes.push(`Showing ${w.top} of ${all}.`);
  return { ...base, labels, values, totals };
}

export async function boardContext(ctx: Ctx) { const fc = await fiscalContext(ctx); return { fyStart: fc.fy.startDate, period: { startDate: fc.period.startDate, endDate: fc.period.endDate } }; }
/** Work out every item of a dashboard. */
export async function runBoard(ctx: Ctx, def: BoardDef): Promise<Record<string, WidgetResult>> {
  await mayUse(ctx); const c = await boardContext(ctx), e = engine(ctx, c.fyStart);
  return Object.fromEntries(await Promise.all(def.widgets.map(async (w) => [w.id, await runWidget(e, w, def, c.period)] as const)));
}

// ── Saved dashboards ──
/** Only administrators and accountants, and only with the General Ledger responsibility: dashboards show the whole ledger. */
async function mayUse(ctx: Ctx) {
  if (!DASHBOARD_ROLES.includes(ctx.role)) throw new DomainError("Only administrators and accountants can use the financial dashboards.", "forbidden");
  const [r] = await ctx.db.select({ id: userResponsibilities.id }).from(userResponsibilities).where(and(eq(userResponsibilities.userId, ctx.userId), eq(userResponsibilities.code, "GL_SUPER")));
  if (!r) throw new DomainError("Your responsibilities do not include the financial dashboards.", "forbidden");
}
type Row = typeof dashboards.$inferSelect;
const mine = (ctx: Ctx, d: Row) => d.createdBy === ctx.userId, sees = (ctx: Ctx, d: Row) => mine(ctx, d) || d.everyone || d.sharedWith.includes(ctx.userId);
/** Whoever can see a dashboard can change it; deleting is for the person who made it, or an administrator. */
const mayDelete = (ctx: Ctx, d: Row) => mine(ctx, d) || ctx.role === "admin";

export async function listBoards(ctx: Ctx) {
  await mayUse(ctx);
  const rows = await ctx.db.select({ d: dashboards, by: users.name }).from(dashboards).innerJoin(users, eq(users.id, dashboards.createdBy)).where(eq(dashboards.companyId, ctx.companyId)).orderBy(asc(dashboards.name), asc(dashboards.id));
  return rows.filter((r) => sees(ctx, r.d)).map((r) => ({ ...r.d, by: r.by, mine: mine(ctx, r.d), canDelete: mayDelete(ctx, r.d) }));
}
export async function getBoard(ctx: Ctx, id: number) { return (await listBoards(ctx)).find((b) => b.id === id) ?? null; }
/** People a dashboard can be shared with: they already may see the financial dashboards. */
export async function boardPeople(ctx: Ctx, db: Ctx["db"] | Tx = ctx.db) {
  return db.select({ id: users.id, name: users.name }).from(users).innerJoin(userResponsibilities, and(eq(userResponsibilities.userId, users.id), eq(userResponsibilities.code, "GL_SUPER"))).where(and(eq(users.companyId, ctx.companyId), eq(users.isActive, true), inArray(users.role, ["admin", "accountant"]), ne(users.id, ctx.userId))).orderBy(asc(users.name));
}
export type BoardInput = { id?: number | null; name: string; about?: string; everyone?: boolean; sharedWith?: number[]; definition: unknown };
export async function saveBoard(ctx: Ctx, v: BoardInput) {
  await mayUse(ctx); const title = String(v.name ?? "").trim(), about = String(v.about ?? "").trim(), def = cleanBoard(v.definition);
  assert(title, "Name the dashboard."); assert(title.length <= 80 && about.length <= 300, "Use a shorter name or description."); assert(def.widgets.length, "Add at least one number or chart.");
  return inTx(ctx, async (tx) => {
    for (const [k, split, t] of [["departmentId", "department", departments], ["locationId", "location", locations], ["projectId", "project", projects]] as const) if (def.filters[k]) { const [x] = await tx.select({ id: t.id }).from(t).where(and(eq(t.id, def.filters[k]!), eq(t.companyId, ctx.companyId))); assert(x, `Choose a ${split} from the list.`); }
    const [old] = v.id ? await tx.select().from(dashboards).where(and(eq(dashboards.id, v.id), eq(dashboards.companyId, ctx.companyId))) : []; if (v.id) assert(old && sees(ctx, old), "Dashboard not found.");
    const owner = old?.createdBy ?? ctx.userId, known = new Set((await boardPeople(ctx, tx)).map((p) => p.id)), asked = [...new Set((Array.isArray(v.sharedWith) ? v.sharedWith : []).map(Number))].filter((x) => x !== owner && (known.has(x) || x === ctx.userId)), everyone = v.everyone === true, sharedWith = everyone ? [] : asked.sort((a, b) => a - b);
    const [same] = await tx.select({ id: dashboards.id }).from(dashboards).where(and(eq(dashboards.companyId, ctx.companyId), eq(dashboards.createdBy, owner), eq(dashboards.name, title), v.id ? ne(dashboards.id, v.id) : undefined)); assert(!same, "There is already a dashboard with that name.");
    const values = { name: title, about, definition: def, everyone, sharedWith, updatedAt: new Date() };
    const [r] = old ? await tx.update(dashboards).set(values).where(eq(dashboards.id, old.id)).returning() : await tx.insert(dashboards).values({ ...values, companyId: ctx.companyId, createdBy: ctx.userId }).returning();
    const seen = (d: Row) => ({ name: d.name, items: d.definition.widgets.length, everyone: d.everyone, sharedWith: d.sharedWith });
    await audit(tx, ctx, { entity: "dashboard", entityId: r.id, action: old ? "update" : "create", oldValues: old && seen(old), newValues: seen(r) }); return r.id;
  });
}
export async function deleteBoard(ctx: Ctx, id: number) {
  await mayUse(ctx);
  await inTx(ctx, async (tx) => {
    const [d] = await tx.select().from(dashboards).where(and(eq(dashboards.id, id), eq(dashboards.companyId, ctx.companyId))); assert(d && sees(ctx, d), "Dashboard not found."); assert(mayDelete(ctx, d), "Only the person who made a dashboard, or an administrator, can delete it.");
    await tx.delete(dashboards).where(eq(dashboards.id, id)); await audit(tx, ctx, { entity: "dashboard", entityId: id, action: "delete", oldValues: { name: d.name } });
  });
}
