import { DomainError } from "./errors";
import type { Ctx, Role } from "./context";

/** Segregation of duties (PDF §15 "Access control"). */
const CAN: Record<string, Role[]> = {
  "journal.create": ["admin", "accountant"],
  "journal.approve": ["admin", "approver"],
  "journal.post": ["admin", "accountant", "approver"],
  "journal.reverse": ["admin", "accountant"],
  "journal.opening": ["admin"],
  "period.close": ["admin", "accountant"],
  "period.reopen": ["admin"],
  "tax.configure": ["admin", "tax_filer"],
  "tax.file": ["admin", "tax_filer"],
  "master.edit": ["admin", "accountant"],
  "ar.post": ["admin", "accountant"],
  "ap.post": ["admin", "accountant"],
  "payment.create": ["admin", "accountant"],
  "payment.approve": ["admin", "approver"],
};
export type Permission = keyof typeof CAN;

export function can(ctx: Pick<Ctx, "role">, perm: Permission): boolean {
  return CAN[perm]?.includes(ctx.role) ?? false;
}

export function requirePermission(ctx: Pick<Ctx, "role">, perm: Permission) {
  if (!can(ctx, perm)) throw new DomainError(`Your role (${ctx.role}) is not allowed to ${perm.replace(".", ": ")}.`, "forbidden");
}
