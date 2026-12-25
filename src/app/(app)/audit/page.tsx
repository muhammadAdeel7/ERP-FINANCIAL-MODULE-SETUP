import Link from "next/link";
import { and, desc, eq, inArray, notInArray } from "drizzle-orm";
import { apBills, apPayments, arInvoices, arReceipts, auditLog, fixedAssets, journals, parties, periods, users } from "@/db/schema";
import { getCtx } from "@/lib/session";
import { canOpen } from "@/lib/responsibilities";
import { ACTION, changes } from "@/components/history";
import { Card, PageHeader } from "@/components/ui";

/** Plain names for each kind of record, and where to open one. */
const KINDS: Record<string, { label: string; one: string; href?: string }> = {
  journal: { label: "Journals", one: "Journal", href: "/gl/journals/" },
  recurring_journal: { label: "Recurring journals", one: "Recurring journal" },
  ar_invoice: { label: "Sales invoices", one: "Sales invoice", href: "/ar/invoices/" },
  ar_receipt: { label: "Receipts", one: "Receipt", href: "/ar/receipts/" },
  ap_bill: { label: "Supplier bills", one: "Supplier bill", href: "/ap/bills/" },
  ap_payment: { label: "Supplier payments", one: "Supplier payment", href: "/ap/payments/" },
  party: { label: "Customers and suppliers", one: "Customer / supplier", href: "/parties/" },
  period: { label: "Periods", one: "Period" },
  tax_period: { label: "Tax returns", one: "Tax return" },
  tax_code: { label: "Tax codes", one: "Tax code" },
  wht_challan: { label: "Withholding challans", one: "Withholding challan" },
  user: { label: "Users and sign-ins", one: "User", href: "/setup/users/" },
  fixed_asset: { label: "Fixed assets", one: "Fixed asset", href: "/fa/assets/" },
  bank_statement: { label: "Bank statements", one: "Bank statement" },
  approval: { label: "Approvals", one: "Approval request" },
  schedule: { label: "Schedules", one: "Schedule", href: "/gl/schedules/" },
  budget: { label: "Budgets", one: "Budget", href: "/gl/budgets/" },
  purchase_order: { label: "Purchase orders", one: "Purchase order", href: "/ap/orders/" },
  item: { label: "Items", one: "Item", href: "/items/" },
  stock_doc: { label: "Stock entries", one: "Stock entry", href: "/inv/entries/" },
  goods_receipt: { label: "Goods received", one: "Goods receipt" },
  expense_claim: { label: "Expense claims", one: "Expense claim", href: "/ap/expenses/" },
  employee_advance: { label: "Staff advances", one: "Staff advance" },
  expense_category: { label: "Expense categories", one: "Expense category" },
  collection_note: { label: "Collection notes", one: "Collection note" },
  ecl_run: { label: "Expected credit losses", one: "Expected credit loss" },
  close: { label: "Month-end closes", one: "Month-end close" },
  close_task: { label: "Close tasks", one: "Close task" },
  reconciliation: { label: "Reconciliations", one: "Reconciliation" },
  year_end: { label: "Year-ends", one: "Year-end" },
  exchange_rate: { label: "Exchange rates", one: "Exchange rate" },
  fx_revaluation: { label: "Revaluations", one: "Revaluation" },
  bank_account: { label: "Bank accounts", one: "Bank account" },
  employee: { label: "Employees", one: "Employee", href: "/pay/employees/" },
  payroll_run: { label: "Payroll", one: "Payroll", href: "/pay/runs/" },
  pay_component: { label: "Pay items", one: "Pay item" },
  payroll_rates: { label: "Payroll rates", one: "Payroll rates" },
  backup: { label: "Backups", one: "Backup" },
  upload: { label: "Uploads", one: "Upload" },
  project: { label: "Projects", one: "Project", href: "/projects/" },
  timesheet: { label: "Timesheets", one: "Timesheet" },
  joint_venture: { label: "Joint ventures", one: "Joint venture", href: "/jv/" },
  group_company: { label: "Group companies", one: "Group company" },
  group_accounts: { label: "Group accounts", one: "Group accounts", href: "/group/" },
  allocation: { label: "Cost allocations", one: "Cost allocation" },
  department: { label: "Departments", one: "Department" },
  account: { label: "Accounts", one: "Account" },
  bom: { label: "Bills of materials", one: "Bill of materials" },
  work_order: { label: "Work orders", one: "Work order", href: "/mfg/orders/" },
  revenue_contract: { label: "Revenue contracts", one: "Revenue contract", href: "/ar/contracts/" },
  recurring_invoice: { label: "Recurring invoices", one: "Recurring invoice" },
  hub_rule: { label: "Accounting hub rules", one: "Hub rule" },
  hub_event: { label: "Accounting hub events", one: "Hub event" },
  audit_engagement: { label: "Audits", one: "Audit", href: "/audits/" },
  plan: { label: "Scenarios", one: "Scenario" },
  saved_report: { label: "Saved reports", one: "Saved report" },
  dashboard: { label: "Dashboards", one: "Dashboard" },
  register_record: { label: "Registers", one: "Register entry" },
  cash_count: { label: "Cash counts", one: "Cash count" },
  approval_rule: { label: "Approval rules", one: "Approval rule" },
  delegation: { label: "Approvals handed over", one: "Approval handover" },
  api_key: { label: "Access keys", one: "Access key" },
};

/** Pay is confidential: only people with payroll access see its history. */
const PAY_KINDS = ["employee", "payroll_run", "pay_component", "payroll_rates"];

const money = (v: unknown) => (v == null || v === "" || isNaN(Number(v)) ? null : Number(v).toLocaleString("en-PK", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

/** The one-line summary of a logged record: its number or name, and its amount if it has one. */
function describe(v: unknown) {
  if (!v || typeof v !== "object") return null;
  const r = v as Record<string, unknown>;
  const name = (r.number ?? r.name ?? r.code ?? r.description ?? r.email) as string | undefined;
  const amt = money(r.total ?? r.amount ?? r.cost ?? r.net);
  return [name, amt && `Rs ${amt}`].filter(Boolean).join(", ") || null;
}

export default async function Audit({ searchParams }: { searchParams: Promise<{ entity?: string }> }) {
  const { entity } = await searchParams;
  const ctx = await getCtx();
  const pay = canOpen("/pay/runs", ctx.responsibilities, ctx.role);
  const rows = await ctx.db.select({ a: auditLog, u: users.name }).from(auditLog).leftJoin(users, eq(users.id, auditLog.userId))
    .where(and(eq(auditLog.companyId, ctx.companyId), entity ? eq(auditLog.entity, entity) : undefined, pay ? undefined : notInArray(auditLog.entity, PAY_KINDS))).orderBy(desc(auditLog.id)).limit(500);
  // Each record's current number or name, so every row says which one it was.
  const idsOf = (e: string) => [...new Set(rows.filter(({ a }) => a.entity === e && a.entityId != null).map(({ a }) => a.entityId!))];
  const look = async (e: string, q: (ids: number[]) => Promise<{ id: number; n: string }[]>) => { const ids = idsOf(e); return ids.length ? (await q(ids)).map((r) => [`${e}:${r.id}`, r.n] as const) : []; };
  const db = ctx.db;
  const names = new Map<string, string>((await Promise.all([
    look("journal", (ids) => db.select({ id: journals.id, n: journals.number }).from(journals).where(inArray(journals.id, ids))),
    look("ar_invoice", (ids) => db.select({ id: arInvoices.id, n: arInvoices.number }).from(arInvoices).where(inArray(arInvoices.id, ids))),
    look("ar_receipt", (ids) => db.select({ id: arReceipts.id, n: arReceipts.number }).from(arReceipts).where(inArray(arReceipts.id, ids))),
    look("ap_bill", (ids) => db.select({ id: apBills.id, n: apBills.number }).from(apBills).where(inArray(apBills.id, ids))),
    look("ap_payment", (ids) => db.select({ id: apPayments.id, n: apPayments.number }).from(apPayments).where(inArray(apPayments.id, ids))),
    look("fixed_asset", (ids) => db.select({ id: fixedAssets.id, n: fixedAssets.number }).from(fixedAssets).where(inArray(fixedAssets.id, ids))),
    look("party", (ids) => db.select({ id: parties.id, n: parties.legalName }).from(parties).where(inArray(parties.id, ids))),
    look("user", (ids) => db.select({ id: users.id, n: users.name }).from(users).where(inArray(users.id, ids))),
    look("period", (ids) => db.select({ id: periods.id, n: periods.name }).from(periods).where(inArray(periods.id, ids))),
  ])).flat());
  return (<>
    <PageHeader title="Audit trail" subtitle="Every change anyone made: who, when, to which record, and what changed. It cannot be edited or deleted, even by an administrator." />
    <form className="mb-3 flex items-center gap-2">
      <label htmlFor="entity" className="text-[13px] text-muted">Show</label>
      <select id="entity" name="entity" defaultValue={entity ?? ""} className="select !w-auto">
        <option value="">Everything</option>
        {Object.entries(KINDS).filter(([k]) => pay || !PAY_KINDS.includes(k)).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
      </select>
      <button className="btn">Apply</button>
    </form>
    <Card><table className="table"><thead><tr><th>When</th><th>Who</th><th>What happened</th><th>Record</th><th>Details</th></tr></thead>
      <tbody>{rows.length === 0 ? <tr><td colSpan={5} className="py-6 text-center text-muted">Nothing recorded yet.</td></tr> : rows.map(({ a, u }) => {
        const kind = KINDS[a.entity] ?? { one: a.entity.replace(/_/g, " ") };
        const diff = changes(a.oldValues, a.newValues);
        const name = names.get(`${a.entity}:${a.entityId}`);
        const label = name ? `${kind.one} ${name}` : kind.one;
        const ref = a.entityId != null && kind.href ? <Link className="link" href={`${kind.href}${a.entityId}`}>{label}</Link> : label;
        return <tr key={a.id}>
          <td className="whitespace-nowrap text-[12.5px]">{a.at.toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Karachi" })}</td>
          <td>{u ?? "System"}</td>
          <td className="font-medium">{ACTION[a.action] ?? a.action.replace(/[_:]/g, " ")}</td>
          <td>{ref}{(() => { const d = describe(a.newValues ?? a.oldValues); const extra = d && name ? d.replace(name, "").replace(/^, /, "") : d; return extra ? <div className="text-[12px] text-muted">{extra}</div> : null; })()}</td>
          <td className="text-[12.5px]">
            {a.reason && <div>Reason: {a.reason}</div>}
            {diff.length > 0 && <ul className="space-y-0.5 text-muted">{diff.map((d) => <li key={d.field}>{d.field}: <s>{d.from}</s> → <span className="text-ink">{d.to}</span></li>)}</ul>}
            {!a.reason && diff.length === 0 && <span className="text-muted">—</span>}
          </td></tr>;
      })}</tbody></table></Card>
  </>);
}
