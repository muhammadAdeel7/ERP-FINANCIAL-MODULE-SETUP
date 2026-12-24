import { DomainError } from "./errors";
import type { Ctx, Role } from "./context";

/** Segregation of duties (PDF §15 "Access control"). */
const CAN: Record<string, Role[]> = {
  "journal.create": ["admin", "accountant"],
  "journal.approve": ["admin", "approver"],
  "journal.post": ["admin", "accountant", "approver"],
  "journal.reverse": ["admin", "accountant"],
  "journal.opening": ["admin"],
  // Opening and closing periods takes two people: a request (admin or accountant) and an administrator's approval.
  "period.request": ["admin", "accountant"],
  "period.close": ["admin"],
  "period.reopen": ["admin"],
  "approval.decide": ["admin"],
  "tax.configure": ["admin", "tax_filer"],
  "tax.file": ["admin", "tax_filer"],
  "master.edit": ["admin", "accountant"],
  "ar.post": ["admin", "accountant"],
  "ap.post": ["admin", "accountant"],
  "payment.create": ["admin", "accountant"],
  "payment.approve": ["admin", "approver"],
  "fa.manage": ["admin", "accountant"],
  "cm.manage": ["admin", "accountant"],
  "schedule.manage": ["admin", "accountant"],
  "budget.manage": ["admin", "accountant"],
  "budget.approve": ["admin", "approver"],
  "po.manage": ["admin", "accountant"],
  "po.approve": ["admin", "approver"],
  "expense.enter": ["admin", "accountant", "approver", "tax_filer"],
  "expense.approve": ["admin", "approver"],
  "expense.pay": ["admin", "accountant"],
  "credit.manage": ["admin", "accountant"],
  "credit.writeoff": ["admin", "approver"],
  "close.manage": ["admin", "accountant"],
  "close.review": ["admin", "approver"],
  "yearend.close": ["admin"],
  "fx.manage": ["admin", "accountant"],
  "stock.manage": ["admin", "accountant"],
  "stock.approve": ["admin", "approver"],
  "payroll.manage": ["admin", "accountant"],
  "payroll.approve": ["admin", "approver"],
  "project.manage": ["admin", "accountant"],
  "project.approve": ["admin", "approver"],
  "timesheet.enter": ["admin", "accountant", "approver", "tax_filer"],
  "jv.manage": ["admin", "accountant"],
  "group.manage": ["admin", "accountant"],
  "group.approve": ["admin", "approver"],
  "cost.manage": ["admin", "accountant"],
  "hub.manage": ["admin", "accountant"],
  "mfg.manage": ["admin", "accountant"],
  "revenue.manage": ["admin", "accountant"],
  "plan.manage": ["admin", "accountant"],
  "audit.manage": ["admin", "approver"],
  "audit.respond": ["admin", "accountant", "approver", "tax_filer"],
  "register.edit": ["admin", "accountant", "approver", "tax_filer"],
  "register.approve": ["admin", "approver"],
  "workflow.manage": ["admin"],
  "api.manage": ["admin"],
  "setup.manage": ["admin"],
  "users.manage": ["admin"],
  "backup.manage": ["admin"],
};
export type Permission = keyof typeof CAN;

/** The rights table, for the User rights page: which roles hold each permission. */
export const RIGHTS: readonly [Permission, readonly Role[]][] = Object.entries(CAN) as [Permission, Role[]][];

export function can(ctx: Pick<Ctx, "role">, perm: Permission): boolean {
  return CAN[perm]?.includes(ctx.role) ?? false;
}

export function requirePermission(ctx: Pick<Ctx, "role">, perm: Permission) {
  if (!can(ctx, perm)) throw new DomainError(`Your role (${ctx.role}) is not allowed to ${perm.replace(".", ": ")}.`, "forbidden");
}
