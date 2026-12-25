/**
 * Oracle E-Business Suite-style responsibilities: each one is a named menu of functions,
 * with its Setup functions grouped at the bottom. A user sees the responsibilities assigned to
 * them (Setup → Users). What they may actually do is still decided by their role (permissions.ts).
 */
/** A menu function. `roles` limits it to those roles (it is hidden and closed to everyone else). */
export type MenuItem = { label: string; href: string; roles?: string[] };
export type MenuGroup = { title: string; items: MenuItem[] };
export type Responsibility = { code: string; name: string; short: string; groups: MenuGroup[]; setup: MenuGroup[] };

const GL_JOURNALS: MenuGroup = { title: "Journals", items: [
  { label: "Enter journal", href: "/gl/journals/new" },
  { label: "Journal inquiry", href: "/gl/journals" },
  { label: "Approve journals", href: "/gl/journals?status=pending_approval" },
  { label: "Recurring journals", href: "/gl/recurring" },
  { label: "Import journals", href: "/gl/journals/import" },
  { label: "Accounting hub", href: "/gl/hub" },
] };
const GL_INQUIRY: MenuGroup = { title: "Inquiry", items: [
  { label: "Account balances", href: "/gl/accounts" },
  { label: "Audit trail", href: "/audit" },
] };
const GL_PERIODS: MenuGroup = { title: "Periods", items: [
  { label: "Open and close periods", href: "/gl/periods" },
  { label: "Month-end close", href: "/gl/close" },
  { label: "Reconciliations", href: "/gl/reconciliations" },
  { label: "Year-end", href: "/gl/year-end" },
  { label: "Approvals", href: "/approvals" },
  { label: "Waiting for approval", href: "/approvals/waiting" },
] };
const GL_SCHEDULES: MenuGroup = { title: "Schedules", items: [
  { label: "Prepaids and deferred revenue", href: "/gl/schedules?kind=prepaid" },
  { label: "Leases", href: "/gl/schedules?kind=lease" },
  { label: "Loans and deposits", href: "/gl/schedules?kind=loan" },
] };
const GL_BUDGETS: MenuGroup = { title: "Budgets", items: [
  { label: "Budgets and variance", href: "/gl/budgets" },
  { label: "Scenarios and forecasts", href: "/plan" },
] };
const GL_REPORTS: MenuGroup = { title: "Reports", items: [
  { label: "Trial balance", href: "/reports/trial-balance" },
  { label: "Financial statements", href: "/reports/financials" },
  { label: "Cash flow statement", href: "/reports/cash-flow" },
  { label: "Changes in equity", href: "/reports/equity" },
  { label: "Registers and ledgers", href: "/reports/registers" },
  { label: "Results by segment", href: "/reports/segments" },
  { label: "Financial ratios", href: "/reports/ratios" },
  { label: "Aging", href: "/reports/aging" },
  { label: "Report builder", href: "/reports/builder" },
] };
const GL_CONTROLS: MenuGroup = { title: "Controls and compliance", items: [
  { label: "Control checks", href: "/gl/checks" },
  { label: "Compliance calendar", href: "/registers/compliance" },
  { label: "Policies", href: "/registers/policies" },
  { label: "Internal controls", href: "/registers/controls" },
  { label: "Control tests", href: "/registers/control-tests" },
  { label: "Exceptions", href: "/registers/exceptions" },
  { label: "Related parties", href: "/registers/related-parties" },
  { label: "Notes to the accounts", href: "/registers/fs-notes" },
  { label: "Document register", href: "/registers/documents" },
] };

const AR_TXN: MenuGroup = { title: "Transactions", items: [
  { label: "Enter invoice", href: "/ar/invoices/new" },
  { label: "Credit and debit notes", href: "/ar/invoices?type=notes" },
  { label: "Transactions summary", href: "/ar/invoices" },
  { label: "Recurring invoices", href: "/ar/recurring" },
  { label: "Revenue contracts", href: "/ar/contracts" },
] };
const AR_RCPT: MenuGroup = { title: "Receipts", items: [
  { label: "Enter receipt", href: "/ar/receipts/new" },
  { label: "Receipts summary", href: "/ar/receipts" },
] };
const AR_CUST: MenuGroup = { title: "Customers", items: [
  { label: "Customers", href: "/parties?type=customer" },
  { label: "New customer", href: "/parties/new?type=customer" },
] };
const AR_CREDIT: MenuGroup = { title: "Credit control", items: [
  { label: "Collections", href: "/ar/collections" },
  { label: "Expected credit losses", href: "/ar/collections/ecl" },
  { label: "Collectors", href: "/registers/collectors" },
] };
const AR_REPORTS: MenuGroup = { title: "Reports", items: [
  { label: "Receivables aging", href: "/reports/aging?side=ar" },
  { label: "Sales tax register (CSV)", href: "/tax/returns" },
] };

const AP_INV: MenuGroup = { title: "Invoices", items: [
  { label: "Enter supplier invoice", href: "/ap/bills/new" },
  { label: "Invoice inquiry", href: "/ap/bills" },
] };
const AP_ORDERS: MenuGroup = { title: "Purchase orders", items: [
  { label: "Orders and receipts", href: "/ap/orders" },
  { label: "New purchase order", href: "/ap/orders/new" },
] };
const AP_EXPENSES: MenuGroup = { title: "Staff expenses", items: [
  { label: "Expense claims", href: "/ap/expenses" },
  { label: "Advances", href: "/ap/expenses/advances" },
  { label: "Categories and limits", href: "/ap/expenses/categories" },
] };
const AP_PAY: MenuGroup = { title: "Payments", items: [
  { label: "Enter payment", href: "/ap/payments/new" },
  { label: "Payment run", href: "/ap/payments/batch" },
  { label: "Payment inquiry and approval", href: "/ap/payments" },
  { label: "Bank payment file", href: "/ap/payments/bank-file" },
] };
const AP_SUP: MenuGroup = { title: "Suppliers", items: [
  { label: "Suppliers", href: "/parties?type=vendor" },
  { label: "New supplier", href: "/parties/new?type=vendor" },
  { label: "Supplier bank accounts", href: "/registers/supplier-banks" },
  { label: "Supplier reviews", href: "/registers/supplier-reviews" },
] };
const AP_REPORTS: MenuGroup = { title: "Reports", items: [
  { label: "Payables aging", href: "/reports/aging?side=ap" },
  { label: "Withholding register", href: "/tax/withholding" },
] };

const INV_STOCK: MenuGroup = { title: "Stock", items: [
  { label: "Stock on hand", href: "/inv/stock" },
  { label: "Items", href: "/items" },
] };
const INV_ENTRIES: MenuGroup = { title: "Stock entries", items: [
  { label: "All stock entries", href: "/inv/entries" },
  { label: "Stock count", href: "/inv/entries/new?kind=count" },
  { label: "Adjustment", href: "/inv/entries/new?kind=adjustment" },
  { label: "Transfer between locations", href: "/inv/entries/new?kind=transfer" },
  { label: "Issue for own use", href: "/inv/entries/new?kind=issue" },
  { label: "Landed cost", href: "/inv/entries/new?kind=landed" },
  { label: "Write-down review", href: "/inv/entries/new?kind=writedown" },
  { label: "Opening stock", href: "/inv/entries/new?kind=opening" },
] };
const INV_MFG: MenuGroup = { title: "Manufacturing", items: [
  { label: "Work orders", href: "/mfg/orders" },
  { label: "Bills of materials", href: "/mfg/boms" },
] };
const INV_REPORTS: MenuGroup = { title: "Reports", items: [{ label: "Stock age and profit by item", href: "/inv/reports" }] };

/** Pay is confidential: these pages are in no other responsibility, and the audit trail hides payroll from everyone without them. */
const PAY_MAIN: MenuGroup = { title: "Payroll", items: [
  { label: "Monthly payroll", href: "/pay/runs" },
  { label: "Employees", href: "/pay/employees" },
  { label: "New employee", href: "/pay/employees/new" },
] };
const PAY_REPORTS: MenuGroup = { title: "Reports", items: [
  { label: "Payroll reports", href: "/pay/reports" },
  { label: "Print payslips", href: "/documents?kind=payslip" },
] };
const S_PAY: MenuGroup = { title: "Payroll", items: [
  { label: "Pay items", href: "/pay/items" },
  { label: "Tax and contribution rates", href: "/pay/rates" },
] };

const FA_ASSETS: MenuGroup = { title: "Assets", items: [
  { label: "Asset workbench", href: "/fa/assets" },
  { label: "Add asset", href: "/fa/assets/new" },
  { label: "Additions from Payables", href: "/fa/additions" },
] };
const FA_DEPR: MenuGroup = { title: "Depreciation", items: [{ label: "Run depreciation", href: "/fa/depreciation" }] };
const FA_CARE: MenuGroup = { title: "Care of assets", items: [
  { label: "Insurance", href: "/registers/insurance" },
  { label: "Warranties", href: "/registers/warranty" },
  { label: "Maintenance", href: "/registers/maintenance" },
  { label: "Physical checks", href: "/registers/asset-checks" },
] };
const FA_REPORTS: MenuGroup = { title: "Reports", items: [
  { label: "Asset register (book and tax)", href: "/fa/register" },
  { label: "Movements for the accounts", href: "/fa/movements" },
] };

const CM_STMT: MenuGroup = { title: "Bank statements", items: [
  { label: "Enter or import statement", href: "/cm/statements/new" },
  { label: "Statements and reconciliation", href: "/cm/statements" },
] };
const CM_TREAS: MenuGroup = { title: "Treasury", items: [
  { label: "Bank transfers", href: "/cm/transfers" },
  { label: "Cash position and bank reconciliation", href: "/cm/position" },
  { label: "Cash counts", href: "/cm/cash-count" },
  { label: "Cheque register", href: "/cm/cheques" },
  { label: "Cash forecast", href: "/cm/forecast" },
  { label: "Exchange rates and revaluation", href: "/cm/rates" },
  { label: "Loans and deposits", href: "/gl/schedules?kind=loan" },
] };
const CM_REG: MenuGroup = { title: "Treasury registers", items: [
  { label: "Credit facilities", href: "/registers/facilities" },
  { label: "Loan covenants", href: "/registers/covenants" },
  { label: "Investments", href: "/registers/investments" },
  { label: "Hedges", href: "/registers/hedges" },
  { label: "Company cards", href: "/registers/cards" },
  { label: "Bank signatories", href: "/registers/signatories" },
  { label: "Cheque books", href: "/registers/cheque-books" },
] };

const TAX_MAIN: MenuGroup = { title: "Returns", items: [
  { label: "Monthly sales tax returns", href: "/tax/returns" },
  { label: "Withholding register and challans", href: "/tax/withholding" },
  { label: "Deferred tax", href: "/tax/deferred" },
] };
const TAX_CALENDAR: MenuGroup = { title: "Compliance", items: [{ label: "Compliance calendar", href: "/registers/compliance" }] };

const PRJ_MAIN: MenuGroup = { title: "Projects", items: [
  { label: "Projects", href: "/projects" },
  { label: "Timesheets", href: "/projects/time" },
] };
const JV_MAIN: MenuGroup = { title: "Joint ventures", items: [{ label: "Joint ventures", href: "/jv" }] };
const COST_MAIN: MenuGroup = { title: "Cost accounting", items: [
  { label: "Cost and profit centres", href: "/cost/centres" },
  { label: "Cost allocations", href: "/cost/allocations" },
  { label: "Contribution and break-even", href: "/cost/break-even" },
  { label: "Customer and project profit", href: "/cost/profitability" },
] };
const GRP_MAIN: MenuGroup = { title: "Group accounts", items: [
  { label: "Group accounts", href: "/group" },
  { label: "Group companies", href: "/group/companies" },
] };
const AUD_MAIN: MenuGroup = { title: "Audits", items: [
  { label: "Audits and findings", href: "/audits" },
  { label: "Audit trail", href: "/audit" },
] };

// Setup functions
const S_FIN: MenuGroup = { title: "Financials", items: [
  { label: "Chart of accounts", href: "/gl/accounts" },
  { label: "Accounting calendar", href: "/gl/periods" },
  { label: "Company and legal entity", href: "/setup/company" },
] };
const S_ORG: MenuGroup = { title: "Organization", items: [
  { label: "Departments", href: "/setup/departments" },
  { label: "Locations", href: "/setup/locations" },
  { label: "Organisation chart", href: "/registers/org-units" },
] };
const S_TAX: MenuGroup = { title: "Tax", items: [{ label: "Tax codes, rates and withholding", href: "/tax/codes" }] };
const S_PARTIES: MenuGroup = { title: "Trading partners", items: [
  { label: "Customers and suppliers", href: "/parties" },
  { label: "Items", href: "/items" },
] };
const S_BANKS: MenuGroup = { title: "Banks", items: [{ label: "Bank accounts", href: "/cm/banks" }] };
const S_FA: MenuGroup = { title: "Asset categories", items: [{ label: "Asset categories", href: "/fa/categories" }] };
const S_SEC: MenuGroup = { title: "Security", items: [
  { label: "Add user", href: "/setup/users/new", roles: ["admin"] },
  { label: "User access", href: "/setup/users", roles: ["admin"] },
  { label: "User rights", href: "/setup/users/rights", roles: ["admin"] },
  { label: "Two-factor sign-in", href: "/setup/users/two-factor", roles: ["admin"] },
  { label: "Sign-in history", href: "/setup/users/sign-ins", roles: ["admin"] },
  { label: "Approvals", href: "/approvals", roles: ["admin"] },
  { label: "Approval rules", href: "/setup/approval-rules", roles: ["admin"] },
  { label: "Access for other systems", href: "/setup/api", roles: ["admin"] },
] };
const S_SAFETY: MenuGroup = { title: "Backups and history", items: [
  { label: "Backups and restore", href: "/setup/backups", roles: ["admin"] },
  { label: "Change history", href: "/audit" },
] };
const S_DATA: MenuGroup = { title: "Data", items: [{ label: "Upload data", href: "/setup/upload", roles: ["admin", "accountant"] }] };
/** Printable documents: invoices, notes, vouchers, certificates and statements. */
const DOCS_ALL: MenuGroup = { title: "Documents", items: [{ label: "Invoices and vouchers", href: "/documents" }] };
const DOCS_AR: MenuGroup = { title: "Documents", items: [
  { label: "Print invoices and notes", href: "/documents?kind=invoice" },
  { label: "Customer statements", href: "/documents?kind=statement" },
] };
const DOCS_AP: MenuGroup = { title: "Documents", items: [
  { label: "Print payment vouchers", href: "/documents?kind=payment" },
  { label: "Withholding certificates", href: "/documents?kind=wht-certificate" },
] };
/** Last in every responsibility's menu: the guide book. */
const S_HELP: MenuGroup = { title: "Help", items: [{ label: "Guide book", href: "/guide" }] };

export const RESPONSIBILITIES: Responsibility[] = [
  {
    code: "GL_SUPER", name: "General Ledger Super User", short: "General Ledger",
    groups: [GL_JOURNALS, GL_INQUIRY, GL_PERIODS, GL_SCHEDULES, GL_BUDGETS, GL_REPORTS, GL_CONTROLS, DOCS_ALL,
      { title: "Subledgers", items: [
        { label: "Receivables transactions", href: "/ar/invoices" },
        { label: "Receipts", href: "/ar/receipts" },
        { label: "Collections", href: "/ar/collections" },
        { label: "Purchase orders", href: "/ap/orders" },
        { label: "Payables invoices", href: "/ap/bills" },
        { label: "Payments", href: "/ap/payments" },
        { label: "Stock on hand", href: "/inv/stock" },
        { label: "Stock entries", href: "/inv/entries" },
        { label: "Stock age and profit", href: "/inv/reports" },
        { label: "Fixed assets", href: "/fa/assets" },
        { label: "Depreciation", href: "/fa/depreciation" },
        { label: "Bank statements and reconciliation", href: "/cm/statements" },
        { label: "Expense claims", href: "/ap/expenses" },
        { label: "Cash position", href: "/cm/position" },
        { label: "Cash forecast", href: "/cm/forecast" },
        { label: "Exchange rates", href: "/cm/rates" },
      ] },
      TAX_MAIN],
    setup: [S_FIN, S_ORG, S_TAX, S_PARTIES, S_BANKS, S_FA, S_DATA, S_SEC, S_SAFETY, S_HELP],
  },
  { code: "AR_MGR", name: "Receivables Manager", short: "Receivables", groups: [AR_TXN, AR_RCPT, AR_CREDIT, AR_CUST, AR_REPORTS, DOCS_AR], setup: [S_PARTIES, S_TAX, S_DATA, S_HELP] },
  { code: "AP_MGR", name: "Payables Manager", short: "Payables", groups: [AP_INV, AP_ORDERS, AP_PAY, AP_EXPENSES, AP_SUP, AP_REPORTS, DOCS_AP], setup: [S_PARTIES, S_TAX, S_BANKS, S_DATA, S_HELP] },
  { code: "INV_MGR", name: "Inventory Manager", short: "Inventory", groups: [INV_STOCK, INV_ENTRIES, INV_MFG, INV_REPORTS], setup: [S_ORG, S_DATA, S_HELP] },
  { code: "PAY_MGR", name: "Payroll Manager", short: "Payroll", groups: [PAY_MAIN, PAY_REPORTS], setup: [S_PAY, S_ORG, S_HELP] },
  { code: "FA_MGR", name: "Fixed Assets Manager", short: "Fixed Assets", groups: [FA_ASSETS, FA_DEPR, FA_CARE, FA_REPORTS], setup: [S_FA, S_ORG, S_HELP] },
  { code: "CM_SUPER", name: "Cash Management Super User", short: "Cash Management", groups: [CM_STMT, CM_TREAS, CM_REG], setup: [S_BANKS, S_HELP] },
  { code: "TAX_MGR", name: "Pakistan Tax Manager", short: "Tax", groups: [TAX_MAIN, TAX_CALENDAR, { title: "Reports", items: [{ label: "Sales tax reconciliation", href: "/tax/returns" }] }], setup: [S_TAX, S_HELP] },
  { code: "PRJ_MGR", name: "Projects and Joint Ventures Manager", short: "Projects", groups: [PRJ_MAIN, JV_MAIN], setup: [S_HELP] },
  { code: "COST_MGR", name: "Cost Accounting Manager", short: "Cost Accounting", groups: [COST_MAIN], setup: [S_ORG, S_HELP] },
  { code: "GRP_FIN", name: "Group Finance Manager", short: "Group Accounts", groups: [GRP_MAIN], setup: [S_HELP] },
  { code: "AUD_MGR", name: "Audit and Controls Manager", short: "Audit", groups: [AUD_MAIN, GL_CONTROLS], setup: [S_HELP] },
];

export const RESP_BY_CODE = new Map(RESPONSIBILITIES.map((r) => [r.code, r]));

/** Responsibilities a new user of each role gets by default. */
export const DEFAULT_RESPONSIBILITIES: Record<string, string[]> = {
  admin: RESPONSIBILITIES.map((r) => r.code),
  accountant: ["GL_SUPER", "AR_MGR", "AP_MGR", "INV_MGR", "FA_MGR", "CM_SUPER", "PRJ_MGR", "COST_MGR", "GRP_FIN"],
  approver: ["GL_SUPER", "AP_MGR", "INV_MGR", "PRJ_MGR", "GRP_FIN", "AUD_MGR"],
  tax_filer: ["TAX_MGR", "GL_SUPER"],
  viewer: ["GL_SUPER"],
};

/** Only these roles may open any dashboard, whatever responsibilities someone has. */
export const DASHBOARD_ROLES: readonly string[] = ["admin", "accountant"];
/** Dashboards, each visible to the responsibilities whose figures it shows. */
export const DASHBOARDS: (MenuItem & { resp: string[] })[] = [
  { label: "Executive summary", href: "/dashboards", resp: ["GL_SUPER"] },
  { label: "Profit and departments", href: "/dashboards/profit", resp: ["GL_SUPER"] },
  { label: "Receivables and payables", href: "/dashboards/working-capital", resp: ["GL_SUPER", "AR_MGR", "AP_MGR"] },
  { label: "Cash and treasury", href: "/dashboards/cash", resp: ["GL_SUPER", "CM_SUPER"] },
  { label: "Tax and compliance", href: "/dashboards/tax", resp: ["GL_SUPER", "TAX_MGR"] },
  { label: "Fixed assets", href: "/dashboards/assets", resp: ["GL_SUPER", "FA_MGR"] },
  { label: "My dashboards", href: "/dashboards/my", resp: ["GL_SUPER"] },
];
export const dashboardsFor = (allowed: string[], role?: string) => DASHBOARDS.filter((d) => !!role && DASHBOARD_ROLES.includes(role) && d.resp.some((r) => allowed.includes(r)));

const allItems = (r: Responsibility) => [...r.groups, ...r.setup].flatMap((g) => g.items);
const forRole = (i: MenuItem, role?: string) => !i.roles || (!!role && i.roles.includes(role));

/** A responsibility's menu as one role sees it: functions limited to other roles are left out. */
export function menuFor(r: Responsibility, role: string): Responsibility {
  const trim = (gs: MenuGroup[]) => gs.map((g) => ({ ...g, items: g.items.filter((i) => forRole(i, role)) })).filter((g) => g.items.length);
  return { ...r, groups: trim(r.groups), setup: trim(r.setup) };
}

/** Which responsibility a path belongs to: the preferred one if it has the function, else the first that does. */
export function responsibilityFor(path: string, preferred: string | undefined, allowed: string[]): Responsibility | undefined {
  const base = (h: string) => h.split("?")[0];
  const has = (r: Responsibility) => allItems(r).some((i) => base(i.href) === path || (base(i.href) !== "/" && path.startsWith(base(i.href) + "/")));
  const mine = RESPONSIBILITIES.filter((r) => allowed.includes(r.code));
  const pref = mine.find((r) => r.code === preferred);
  if (pref && has(pref)) return pref;
  return mine.find(has) ?? pref ?? mine[0];
}

/** Pages every signed-in user may open, whatever their responsibilities. */
// Approvals: everyone sees their own requests; only administrators can decide.
// Alerts and files check the user's responsibilities item by item.
const OPEN_TO_ALL = ["/", "/account", "/approvals", "/guide", "/alerts", "/files", "/notifications"];
/** CSV exports, keyed by report, allowed to whoever can open the matching screen. */
const PRINT_OWNER: Record<string, string> = {
  invoice: "/ar/invoices", "credit-note": "/ar/invoices", "debit-note": "/ar/invoices", statement: "/ar/invoices", receipt: "/ar/receipts",
  bill: "/ap/bills", "supplier-note": "/ap/bills", payment: "/ap/payments", "wht-certificate": "/ap/payments", journal: "/gl/journals", payslip: "/pay/runs",
  reminder: "/ar/collections", "asset-tags": "/fa/assets",
};
const EXPORTS: Record<string, string> = {
  "sales-register": "/tax/returns", "purchase-register": "/tax/returns", withholding: "/tax/withholding", "trial-balance": "/reports/trial-balance", register: "/reports/registers", budget: "/gl/budgets", schedules: "/gl/schedules", stock: "/inv/stock",
  payroll: "/pay/runs", "salary-bank": "/pay/runs", "payroll-year": "/pay/reports",
};
const covers = (href: string, path: string) => {
  const b = href.split("?")[0];
  return b === path || (b !== "/" && path.startsWith(b + "/"));
};

/**
 * Whether a user with these responsibilities may open a path. Menus are the access list, as in
 * Oracle EBS: a page is open only if one of the user's responsibilities includes its function.
 */
export function canOpen(path: string, allowed: string[], role?: string): boolean {
  if (OPEN_TO_ALL.some((p) => p === path || (p !== "/" && path.startsWith(p + "/")))) return true;
  if (path === "/dashboards" || path.startsWith("/dashboards/")) return dashboardsFor(allowed, role).some((d) => d.href === path || (d.href === "/dashboards/my" && path.startsWith("/dashboards/my/")));
  // Printed documents follow the module that owns them (src/domain/documents.ts KINDS).
  if (path.startsWith("/print/")) {
    const kind = path.split("/")[2] ?? "";
    if (kind === "batch") return canOpen("/documents", allowed, role);
    const owner = PRINT_OWNER[kind];
    return !!owner && canOpen(owner, allowed, role);
  }
  if (path.startsWith("/export/")) {
    const target = EXPORTS[path.split("/")[2] ?? ""];
    return !!target && canOpen(target, allowed, role);
  }
  const items = RESPONSIBILITIES.filter((r) => allowed.includes(r.code)).flatMap(allItems);
  // The most specific function decides, so a role-limited page under an open one stays closed.
  const match = items.filter((i) => covers(i.href, path)).sort((a, b) => b.href.split("?")[0].length - a.href.split("?")[0].length);
  if (!match.length) return false;
  const best = match[0].href.split("?")[0].length;
  return match.filter((i) => i.href.split("?")[0].length === best).some((i) => forRole(i, role));
}
