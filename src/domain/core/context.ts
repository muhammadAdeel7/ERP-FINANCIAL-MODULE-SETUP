import type { DB } from "@/db/client";

export type Role = "admin" | "accountant" | "approver" | "tax_filer" | "viewer";

/** Who is acting, for which company. Every domain service takes one. */
export interface Ctx {
  db: DB;
  companyId: number;
  userId: number;
  role: Role;
}
