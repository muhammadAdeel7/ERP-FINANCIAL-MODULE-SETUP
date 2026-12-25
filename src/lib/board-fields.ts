/**
 * What a dashboard can show, and how the figures are linked. Every figure names the things it can be split by, so a
 * chart can only be made from figures that really connect. Worked-out figures (margins, ratios) name the figures they
 * come from. Used by the dashboard maker in the browser and checked again on the server.
 */
import { assert } from "@/domain/core/errors";
import { D, formatMoney, type Decimal } from "@/domain/money";

export type Unit = "money" | "percent" | "ratio" | "days";
export const SPLITS = {
  none: "One total", month: "Month", quarter: "Quarter", department: "Department", location: "Location", project: "Project",
  category: "Account group", account: "Account", customer: "Customer", supplier: "Supplier", item: "Item", age: "How late",
} as const;
export type Split = keyof typeof SPLITS;
export const isTime = (s: Split) => s === "month" || s === "quarter";

type Vals = Record<string, Decimal>;
export type Figure = {
  label: string; group: string; unit: Unit; by: Split[]; help: string; href?: string;
  /** Whether a rise is good news (1), bad news (-1) or neither (0). */ good: 1 | -1 | 0;
  /** Worked out from other figures; null when it has no meaning, such as a margin without revenue. */
  from?: string[]; calc?: (v: Vals, days: number) => Decimal | null;
  /** Only a step towards other figures: never offered on its own. */ hidden?: boolean;
};
const SEG: Split[] = ["month", "quarter", "department", "location", "project"], LEDGER: Split[] = [...SEG, "category", "account"], TIME: Split[] = ["month", "quarter"], PLAN: Split[] = ["month", "quarter", "department"];
const share = (a: Decimal, b: Decimal) => (b.isZero() ? null : a.div(b).times(100));
const over = (a: Decimal, b: Decimal) => (b.isZero() ? null : a.div(b));

export const FIGURES: Record<string, Figure> = {
  revenue: { label: "Revenue", group: "Profit", unit: "money", by: LEDGER, good: 1, help: "Everything earned from sales, before costs", href: "/reports/financials" },
  costOfSales: { label: "Cost of sales", group: "Profit", unit: "money", by: LEDGER, good: -1, help: "Direct cost of what was sold", href: "/reports/financials" },
  operatingExpenses: { label: "Operating expenses", group: "Profit", unit: "money", by: LEDGER, good: -1, help: "Salaries, rent, administration and other running costs", href: "/reports/financials" },
  otherIncome: { label: "Other income less other expenses", group: "Profit", unit: "money", by: LEDGER, good: 1, help: "Interest, exchange differences, finance cost and disposals", href: "/reports/financials" },
  incomeTax: { label: "Income tax", group: "Profit", unit: "money", by: LEDGER, good: -1, help: "Income tax charged in the accounts", href: "/reports/financials" },
  staffCosts: { label: "Staff costs", group: "Profit", unit: "money", by: LEDGER, good: -1, help: "Accounts in the Staff costs group" },
  financeCosts: { label: "Finance cost", group: "Profit", unit: "money", by: SEG, good: -1, help: "Interest and mark-up" },
  nonCash: { label: "Depreciation and other non-cash charges", group: "Profit", unit: "money", by: LEDGER, good: 0, help: "Accounts in the Non-cash charges group" },
  expenses: { label: "Total expenses", group: "Profit", unit: "money", by: LEDGER, good: -1, help: "Cost of sales plus operating expenses", from: ["costOfSales", "operatingExpenses"], calc: (v) => v.costOfSales.plus(v.operatingExpenses), href: "/reports/financials" },
  grossProfit: { label: "Gross profit", group: "Profit", unit: "money", by: SEG, good: 1, help: "Revenue less cost of sales", from: ["revenue", "costOfSales"], calc: (v) => v.revenue.minus(v.costOfSales), href: "/reports/financials" },
  operatingProfit: { label: "Operating profit", group: "Profit", unit: "money", by: SEG, good: 1, help: "Gross profit less operating expenses", from: ["grossProfit", "operatingExpenses"], calc: (v) => v.grossProfit.minus(v.operatingExpenses), href: "/reports/financials" },
  ebitda: { label: "EBITDA", group: "Profit", unit: "money", by: SEG, good: 1, help: "Operating profit before depreciation, amortization and other non-cash charges", from: ["operatingProfit", "nonCash"], calc: (v) => v.operatingProfit.plus(v.nonCash) },
  netProfit: { label: "Net profit", group: "Profit", unit: "money", by: SEG, good: 1, help: "Profit after every cost and income tax", from: ["operatingProfit", "otherIncome", "incomeTax"], calc: (v) => v.operatingProfit.plus(v.otherIncome).minus(v.incomeTax), href: "/reports/financials" },
  grossMargin: { label: "Gross margin", group: "Margins", unit: "percent", by: SEG, good: 1, help: "Gross profit as a share of revenue", from: ["grossProfit", "revenue"], calc: (v) => share(v.grossProfit, v.revenue) },
  operatingMargin: { label: "Operating margin", group: "Margins", unit: "percent", by: SEG, good: 1, help: "Operating profit as a share of revenue", from: ["operatingProfit", "revenue"], calc: (v) => share(v.operatingProfit, v.revenue) },
  netMargin: { label: "Net margin", group: "Margins", unit: "percent", by: SEG, good: 1, help: "Net profit as a share of revenue", from: ["netProfit", "revenue"], calc: (v) => share(v.netProfit, v.revenue) },
  staffShare: { label: "Staff costs as a share of revenue", group: "Margins", unit: "percent", by: SEG, good: -1, help: "Staff costs divided by revenue", from: ["staffCosts", "revenue"], calc: (v) => share(v.staffCosts, v.revenue) },

  cash: { label: "Cash and bank", group: "Cash", unit: "money", by: [...TIME, "account"], good: 1, help: "Balance of all cash and bank accounts at the end date", href: "/cm/position" },
  cashIn: { label: "Money in", group: "Cash", unit: "money", by: TIME, good: 1, help: "Received in bank and cash accounts, without transfers between them", href: "/dashboards/cash" },
  cashOut: { label: "Money out", group: "Cash", unit: "money", by: TIME, good: -1, help: "Paid from bank and cash accounts, without transfers between them", href: "/dashboards/cash" },
  netCash: { label: "Net cash movement", group: "Cash", unit: "money", by: TIME, good: 1, help: "Money in less money out", from: ["cashIn", "cashOut"], calc: (v) => v.cashIn.minus(v.cashOut), href: "/dashboards/cash" },

  sales: { label: "Sales invoiced", group: "Customers", unit: "money", by: [...SEG, "customer", "item"], good: 1, help: "Posted invoices before tax, less credit notes", href: "/ar/invoices" },
  receivables: { label: "Receivables", group: "Customers", unit: "money", by: TIME, good: 0, help: "Trade receivables in the ledger at the end date", href: "/reports/aging?side=ar" },
  owedToUs: { label: "Unpaid customer invoices", group: "Customers", unit: "money", by: ["customer", "age"], good: 0, help: "Open invoices at the end date", href: "/reports/aging?side=ar" },
  lateToUs: { label: "Overdue customer invoices", group: "Customers", unit: "money", by: ["customer", "age"], good: -1, help: "Open invoices past their due date", href: "/reports/aging?side=ar" },
  salesTotal: { label: "Invoices with tax", group: "Customers", unit: "money", by: [], good: 0, help: "", hidden: true },
  dso: { label: "Days to collect (DSO)", group: "Customers", unit: "days", by: [], good: -1, help: "Average days customers take to pay", from: ["receivables", "salesTotal"], calc: (v, days) => (v.salesTotal.isZero() ? null : v.receivables.div(v.salesTotal).times(days)), href: "/reports/aging?side=ar" },

  purchases: { label: "Purchases billed", group: "Suppliers", unit: "money", by: [...SEG, "supplier"], good: 0, help: "Posted supplier bills before tax, less supplier notes", href: "/ap/bills" },
  payables: { label: "Payables", group: "Suppliers", unit: "money", by: TIME, good: 0, help: "Trade payables in the ledger at the end date", href: "/reports/aging?side=ap" },
  owedByUs: { label: "Unpaid supplier bills", group: "Suppliers", unit: "money", by: ["supplier", "age"], good: 0, help: "Open bills at the end date", href: "/reports/aging?side=ap" },
  lateByUs: { label: "Overdue supplier bills", group: "Suppliers", unit: "money", by: ["supplier", "age"], good: -1, help: "Open bills past their due date", href: "/reports/aging?side=ap" },
  billsTotal: { label: "Bills with tax", group: "Suppliers", unit: "money", by: [], good: 0, help: "", hidden: true },
  dpo: { label: "Days to pay (DPO)", group: "Suppliers", unit: "days", by: [], good: 0, help: "Average days we take to pay suppliers", from: ["payables", "billsTotal"], calc: (v, days) => (v.billsTotal.isZero() ? null : v.payables.div(v.billsTotal).times(days)), href: "/reports/aging?side=ap" },

  inventory: { label: "Stock value", group: "Financial position", unit: "money", by: [...TIME, "account"], good: 0, help: "Balance of the inventory accounts at the end date" },
  currentAssets: { label: "Current assets", group: "Financial position", unit: "money", by: [...TIME, "account"], good: 1, help: "Cash, receivables, stock, prepayments and tax assets" },
  currentLiabilities: { label: "Current liabilities", group: "Financial position", unit: "money", by: [...TIME, "account"], good: -1, help: "Payables, payroll, short-term finance and tax owed" },
  borrowings: { label: "Borrowings", group: "Financial position", unit: "money", by: [...TIME, "account"], good: -1, help: "Short-term finance, loans and leases" },
  totalAssets: { label: "Total assets", group: "Financial position", unit: "money", by: [...TIME, "account"], good: 1, help: "Everything the company owns" },
  totalLiabilities: { label: "Total liabilities", group: "Financial position", unit: "money", by: [...TIME, "account"], good: -1, help: "Everything the company owes" },
  workingCapital: { label: "Working capital", group: "Financial position", unit: "money", by: TIME, good: 1, help: "Current assets less current liabilities", from: ["currentAssets", "currentLiabilities"], calc: (v) => v.currentAssets.minus(v.currentLiabilities) },
  netWorth: { label: "Net assets", group: "Financial position", unit: "money", by: TIME, good: 1, help: "Total assets less total liabilities", from: ["totalAssets", "totalLiabilities"], calc: (v) => v.totalAssets.minus(v.totalLiabilities) },
  currentRatio: { label: "Current ratio", group: "Financial position", unit: "ratio", by: TIME, good: 1, help: "Current assets divided by current liabilities", from: ["currentAssets", "currentLiabilities"], calc: (v) => over(v.currentAssets, v.currentLiabilities), href: "/reports/ratios" },
  debtToNetAssets: { label: "Borrowings to net assets", group: "Financial position", unit: "ratio", by: TIME, good: -1, help: "Borrowings divided by net assets", from: ["borrowings", "netWorth"], calc: (v) => over(v.borrowings, v.netWorth), href: "/reports/ratios" },

  budgetRevenue: { label: "Budgeted revenue", group: "Budget", unit: "money", by: [...PLAN, "category", "account"], good: 0, help: "From the approved base budget", href: "/gl/budgets" },
  budgetExpenses: { label: "Budgeted expenses", group: "Budget", unit: "money", by: [...PLAN, "category", "account"], good: 0, help: "Cost of sales and operating expenses in the approved base budget", href: "/gl/budgets" },
  budgetProfit: { label: "Budgeted operating profit", group: "Budget", unit: "money", by: PLAN, good: 0, help: "Budgeted revenue less budgeted expenses", from: ["budgetRevenue", "budgetExpenses"], calc: (v) => v.budgetRevenue.minus(v.budgetExpenses), href: "/gl/budgets" },
  revenueAchieved: { label: "Revenue against budget", group: "Budget", unit: "percent", by: PLAN, good: 1, help: "Revenue as a share of budgeted revenue", from: ["revenue", "budgetRevenue"], calc: (v) => share(v.revenue, v.budgetRevenue), href: "/gl/budgets" },
  budgetUsed: { label: "Expenses against budget", group: "Budget", unit: "percent", by: PLAN, good: -1, help: "Expenses as a share of budgeted expenses", from: ["expenses", "budgetExpenses"], calc: (v) => share(v.expenses, v.budgetExpenses), href: "/gl/budgets" },
};
export const GROUPS = [...new Set(Object.values(FIGURES).map((f) => f.group))];
export const figuresIn = (group: string) => Object.entries(FIGURES).filter(([, f]) => f.group === group && !f.hidden);
const BALANCES = ["cash", "receivables", "payables", "inventory", "currentAssets", "currentLiabilities", "borrowings", "totalAssets", "totalLiabilities"];
/** A balance at a date: months of it are not added together. */
export const isBalance = (key: string): boolean => BALANCES.includes(key) || (FIGURES[key].from ?? []).some(isBalance);
export const usesBudget = (key: string): boolean => key.startsWith("budget") || (FIGURES[key].from ?? []).some(usesBudget);

export const CHARTS = {
  number: { label: "Number", hint: "One figure in a tile", max: 1 }, columns: { label: "Columns", hint: "Months or quarters side by side", max: 3 },
  line: { label: "Line", hint: "How figures move over time", max: 3 }, bars: { label: "Ranking", hint: "Largest first, such as top customers", max: 1 }, table: { label: "Table", hint: "Exact figures in rows", max: 4 },
} as const;
export type Chart = keyof typeof CHARTS;
export const PERIODS = { month: "This month", quarter: "This quarter", ytd: "This year so far", last12: "Last 12 months", lastYear: "Last financial year" } as const;
export type Period = keyof typeof PERIODS;
export const COMPARE = { none: "Nothing", before: "The period before", year: "The same time last year" } as const;
export const SIZES = { small: "Quarter of the row", half: "Half of the row", full: "Whole row" } as const;
export type Filters = { departmentId: number | null; locationId: number | null; projectId: number | null };
export const FILTERS = [["departmentId", "department"], ["locationId", "location"], ["projectId", "project"]] as const;

export type Widget = { id: string; chart: Chart; figures: string[]; by: Split; period: Period | "board"; compare: keyof typeof COMPARE; size: keyof typeof SIZES; title: string; top: number };
export type BoardDef = { period: Period; filters: Filters; widgets: Widget[] };

/** What the chosen figures can all be split by, for this kind of chart. */
export function splitsFor(chart: Chart, figures: string[]): Split[] {
  if (chart === "number") return ["none"];
  const all = figures.map((f) => FIGURES[f]?.by ?? []), common = (all[0] ?? []).filter((s) => all.every((x) => x.includes(s)));
  return chart === "columns" || chart === "line" ? common.filter(isTime) : chart === "table" ? common : common.filter((s) => !isTime(s));
}
/** Whether a figure can sit beside the ones already chosen in one chart. */
export const fits = (chart: Chart, chosen: string[], key: string) => {
  const f = FIGURES[key]; if (!f || f.hidden || !splitsFor(chart, [key]).length) return false;
  const rest = chosen.filter((c) => c !== key); return !rest.length || (f.unit === FIGURES[rest[0]].unit && splitsFor(chart, [...rest, key]).length > 0);
};
export const titleOf = (w: Pick<Widget, "title" | "figures" | "by">) => w.title || `${w.figures.map((f, i) => (i ? FIGURES[f].label.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase()) : FIGURES[f].label)).join(w.figures.length > 2 ? ", " : " and ")}${w.by === "none" ? "" : ` by ${SPLITS[w.by].toLowerCase()}`}`;

const has = <T extends object>(o: T, k: unknown): k is keyof T => typeof k === "string" && Object.hasOwn(o, k);
const id = (v: unknown) => (Number.isInteger(Number(v)) && Number(v) > 0 ? Number(v) : null);
export const cleanFilters = (v: unknown): Filters => { const f = (v ?? {}) as Record<string, unknown>; return { departmentId: id(f.departmentId), locationId: id(f.locationId), projectId: id(f.projectId) }; };

/** Check a dashboard from the browser and keep only what is known. */
export function cleanBoard(v: unknown): BoardDef {
  const b = (v ?? {}) as Record<string, unknown>, list = Array.isArray(b.widgets) ? b.widgets : []; assert(list.length <= 24, "A dashboard can hold up to 24 items.");
  const seen = new Set<string>();
  const widgets = list.map((x, i): Widget => {
    const w = (x ?? {}) as Record<string, unknown>, at = `Item ${i + 1}`; assert(has(CHARTS, w.chart), `${at}: choose how to show it.`); const chart = w.chart;
    const figures = [...new Set(Array.isArray(w.figures) ? w.figures : [])].filter((f): f is string => has(FIGURES, f) && !FIGURES[f as string].hidden); assert(figures.length, `${at}: choose a figure.`); assert(figures.length <= CHARTS[chart].max, `${at}: this chart takes up to ${CHARTS[chart].max} figure(s).`);
    assert(figures.every((f) => FIGURES[f].unit === FIGURES[figures[0]].unit), `${at}: amounts, percentages and days cannot share one chart.`);
    const can = splitsFor(chart, figures); assert(can.length, `${at}: these figures do not connect, so they cannot share this chart.`); assert(has(SPLITS, w.by) && can.includes(w.by), `${at}: ${FIGURES[figures[0]].label} cannot be split that way here.`);
    let key = typeof w.id === "string" && /^[\w-]{1,40}$/.test(w.id) ? w.id : `w${i + 1}`; while (seen.has(key)) key += "x"; seen.add(key);
    return { id: key, chart, figures, by: w.by, period: has(PERIODS, w.period) ? w.period : "board", compare: chart === "number" && has(COMPARE, w.compare) ? w.compare : "none", size: has(SIZES, w.size) ? w.size : chart === "number" ? "small" : "half", title: typeof w.title === "string" ? w.title.trim().slice(0, 80) : "", top: Math.min(25, Math.max(3, Math.round(Number(w.top)) || 8)) };
  });
  return { period: has(PERIODS, b.period) ? b.period : "ytd", filters: cleanFilters(b.filters), widgets };
}

export const showValue = (v: number | string | null | undefined, unit: Unit = "money") => {
  if (v === null || v === undefined) return "—"; if (unit === "money") return formatMoney(v); if (unit === "percent") return `${D(v).toFixed(1)}%`;
  if (unit === "days") return `${D(v).toFixed(0)} days`; return D(v).toFixed(2);
};

// ── Ready-made dashboards ──
let n = 0;
const w = (chart: Chart, figures: string[], by: Split = "none", more: Partial<Widget> = {}): Widget => ({ id: `r${++n}`, chart, figures, by, period: "board", compare: "none", size: chart === "number" ? "small" : "half", title: "", top: 8, ...more });
const all: Filters = { departmentId: null, locationId: null, projectId: null };
export const READY: Record<"business" | "finance", { name: string; about: string; def: BoardDef }> = {
  business: { name: "Business overview", about: "The whole business at a glance: growth, profit, cash and the customers behind it.", def: { period: "ytd", filters: all, widgets: [
    w("number", ["revenue"]), w("number", ["netProfit"]), w("number", ["netMargin"]), w("number", ["cash"]),
    w("number", ["revenue"], "none", { period: "month", compare: "before", title: "Revenue this month" }), w("number", ["expenses"], "none", { period: "month", compare: "before", title: "Expenses this month" }), w("number", ["sales"], "none", { period: "month", compare: "before", title: "Invoiced this month" }), w("number", ["lateToUs"]),
    w("columns", ["revenue", "expenses", "netProfit"], "month", { period: "last12" }), w("line", ["cash"], "month", { period: "last12", title: "Cash and bank at each month end" }),
    w("bars", ["sales"], "customer", { title: "Top customers" }), w("bars", ["sales"], "item", { title: "Best-selling items" }),
    w("bars", ["expenses"], "department", { title: "Spending by department" }), w("bars", ["lateToUs"], "customer", { title: "Customers who are late to pay" }),
  ] } },
  finance: { name: "Finance overview", about: "Margins, working capital, cash control and performance against budget.", def: { period: "ytd", filters: all, widgets: [
    w("number", ["grossMargin"]), w("number", ["operatingMargin"]), w("number", ["ebitda"]), w("number", ["netProfit"]),
    w("number", ["workingCapital"]), w("number", ["currentRatio"]), w("number", ["dso"]), w("number", ["dpo"]),
    w("columns", ["revenue", "costOfSales", "operatingExpenses"], "month", { period: "last12" }), w("line", ["grossMargin", "netMargin"], "month", { period: "last12" }),
    w("columns", ["cashIn", "cashOut"], "month", { period: "last12", title: "Money in and out by month" }), w("line", ["receivables", "payables"], "month", { period: "last12", title: "Receivables and payables at each month end" }),
    w("columns", ["expenses", "budgetExpenses"], "month", { title: "Expenses against budget" }), w("bars", ["owedToUs"], "age", { title: "Unpaid customer invoices by age" }),
    w("bars", ["expenses"], "account", { title: "Largest costs" }), w("bars", ["owedByUs"], "supplier", { title: "What we owe suppliers" }),
    w("table", ["revenue", "expenses", "operatingProfit"], "department", { size: "full", title: "Profit by department" }),
  ] } },
};
export const isReady = (k: string): k is keyof typeof READY => Object.hasOwn(READY, k);
