import Link from "next/link";
import { RIGHTS, type Permission } from "@/domain/core/permissions";
import { getCtx } from "@/lib/session";
import { ROLES } from "@/lib/roles";
import { Card, PageHeader } from "@/components/ui";

/** Plain-language name for each permission, grouped by area. */
const NAMES: Record<Permission, [string, string]> = {
  "journal.create": ["General ledger", "Enter journals"],
  "journal.approve": ["General ledger", "Approve journals"],
  "journal.post": ["General ledger", "Post approved journals"],
  "journal.reverse": ["General ledger", "Reverse posted journals"],
  "journal.opening": ["General ledger", "Enter opening balances"],
  "period.request": ["Periods", "Ask to close or reopen a period"],
  "period.close": ["Periods", "Close a period (after approval)"],
  "period.reopen": ["Periods", "Reopen a period (after approval)"],
  "approval.decide": ["Periods", "Approve or reject requests"],
  "ar.post": ["Receivables", "Enter and post sales invoices and receipts"],
  "ap.post": ["Payables", "Enter and post supplier bills"],
  "payment.create": ["Payables", "Enter supplier payments"],
  "payment.approve": ["Payables", "Approve supplier payments"],
  "fa.manage": ["Fixed assets", "Add, depreciate and retire assets"],
  "cm.manage": ["Cash management", "Bank statements, reconciliation, transfers"],
  "tax.configure": ["Tax", "Change tax codes and rates"],
  "tax.file": ["Tax", "Prepare, lock and file returns; ask to unlock"],
  "master.edit": ["Setup", "Customers, suppliers and items"],
  "schedule.manage": ["General ledger", "Prepaids, leases, loans, deposits and deferred revenue"],
  "budget.manage": ["Budgets", "Prepare budgets"],
  "budget.approve": ["Budgets", "Approve, freeze and move budget"],
  "po.manage": ["Payables", "Enter purchase orders and goods received"],
  "stock.manage": ["Inventory", "Stock entries, counts and transfers"],
  "stock.approve": ["Inventory", "Approve and reverse stock entries"],
  "po.approve": ["Payables", "Approve purchase orders and price differences"],
  "expense.enter": ["Expenses", "Enter expense claims"],
  "expense.approve": ["Expenses", "Approve expense claims"],
  "expense.pay": ["Expenses", "Pay claims and advances"],
  "credit.manage": ["Receivables", "Collections, holds and expected losses"],
  "credit.writeoff": ["Receivables", "Write off bad debts"],
  "close.manage": ["Periods", "Work the month-end close and prepare reconciliations"],
  "close.review": ["Periods", "Review reconciliations"],
  "yearend.close": ["Periods", "Close a fiscal year and open the next"],
  "fx.manage": ["Cash management", "Exchange rates and revaluation"],
  "payroll.manage": ["Payroll", "Employees, monthly payroll and salary payments"],
  "payroll.approve": ["Payroll", "Approve and reverse payroll; cancel salary payments"],
  "setup.manage": ["Setup", "Company, departments, locations, banks"],
  "users.manage": ["Setup", "Add users and change their access"],
  "backup.manage": ["Setup", "Back up and restore"],
  "project.manage": ["Projects", "Projects, tasks and project budgets"],
  "project.approve": ["Projects", "Approve timesheets; close and reopen projects"],
  "timesheet.enter": ["Projects", "Enter time"],
  "jv.manage": ["Projects", "Joint ventures: bill and settle partners"],
  "group.manage": ["Group accounts", "Prepare group accounts"],
  "group.approve": ["Group accounts", "Approve group accounts"],
  "cost.manage": ["Cost accounting", "Cost centres and allocations"],
  "hub.manage": ["General ledger", "Accounting hub rules and events"],
  "mfg.manage": ["Inventory", "Bills of materials and work orders"],
  "revenue.manage": ["Receivables", "Revenue contracts"],
  "plan.manage": ["Budgets", "Scenarios and forecasts"],
  "audit.manage": ["Audit and controls", "Plan audits, record and close findings"],
  "audit.respond": ["Audit and controls", "Respond to audit requests and findings"],
  "register.edit": ["Audit and controls", "Add to and change registers"],
  "register.approve": ["Audit and controls", "Approve register entries"],
  "workflow.manage": ["Setup", "Approval rules"],
  "api.manage": ["Setup", "Access keys for other systems"],
};

export default async function UserRights() {
  await getCtx();
  const roles = ROLES.filter(([r]) => r !== "viewer");
  const areas = [...new Set(RIGHTS.map(([p]) => NAMES[p]?.[0] ?? "Other"))];
  return (<>
    <PageHeader title="User rights" subtitle="What each role may do. Every user has one role; change it on the user's page under User access. Viewers can look at everything they can open but change nothing." />
    <Card><div className="overflow-x-auto"><table className="table">
      <thead><tr><th>Right</th>{roles.map(([r, label]) => <th key={r} className="text-center">{label}</th>)}</tr></thead>
      {areas.map((area) => (
        <tbody key={area}>
          <tr><td colSpan={roles.length + 1} className="bg-paper text-[12px] font-semibold text-navy">{area}</td></tr>
          {RIGHTS.filter(([p]) => (NAMES[p]?.[0] ?? "Other") === area).map(([p, who]) => (
            <tr key={p}><td>{NAMES[p]?.[1] ?? p}</td>
              {roles.map(([r]) => <td key={r} className="text-center">{who.includes(r as never) ? <span className="font-semibold text-good" aria-label="yes">✓</span> : <span className="text-muted" aria-label="no">–</span>}</td>)}</tr>))}
        </tbody>))}
    </table></div></Card>
    <p className="mt-3 text-[12.5px] text-muted">Rights are fixed by role so that no one person can both enter and approve the same journal or payment. To give someone different rights, change their role in <Link className="link" href="/setup/users">User access</Link>.</p>
  </>);
}
