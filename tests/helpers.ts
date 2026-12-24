import { and, eq } from "drizzle-orm";
import { createDb, type DB } from "@/db/client";
import { seedCompany } from "@/db/seed";
import * as s from "@/db/schema";
import type { Ctx, Role } from "@/domain/core/context";
import { D, sum } from "@/domain/money";
import { approveJournal, createJournal, postJournal, submitJournal } from "@/domain/gl/journals";

export async function setup() {
  const db = await createDb({ dataDir: "memory://", migrate: true });
  const { company, users } = await seedCompany(db, { demo: true });
  const ctxFor = (role: Role): Ctx => {
    const u = users.find((x) => x.role === role)!;
    return { db, companyId: company.id, userId: u.id, role };
  };
  const party = async (code: string) => (await db.select().from(s.parties).where(and(eq(s.parties.companyId, company.id), eq(s.parties.code, code))))[0];
  const item = async (code: string) => (await db.select().from(s.items).where(and(eq(s.items.companyId, company.id), eq(s.items.code, code))))[0];
  const account = async (code: string) => (await db.select().from(s.accounts).where(and(eq(s.accounts.companyId, company.id), eq(s.accounts.code, code))))[0];
  const bank = (await db.select().from(s.bankAccounts).where(eq(s.bankAccounts.companyId, company.id)))[0];
  const wht = async (code: string) => (await db.select().from(s.whtCategories).where(and(eq(s.whtCategories.companyId, company.id), eq(s.whtCategories.code, code))))[0];
  const period = async (code: string) => (await db.select().from(s.periods).where(and(eq(s.periods.companyId, company.id), eq(s.periods.code, code))))[0];
  return {
    db, company, users, ctxFor, party, item, account, bank, wht, period,
    accountant: ctxFor("accountant"), approver: ctxFor("approver"), admin: ctxFor("admin"), taxFiler: ctxFor("tax_filer"),
  };
}

/** Journal lines of a journal as { accountCode: signed amount (Dr +, Cr −) }, merged per account. */
export async function journalByAccount(db: DB, journalId: number) {
  const rows = await db.select({ code: s.accounts.code, dr: s.journalLines.debit, cr: s.journalLines.credit })
    .from(s.journalLines).innerJoin(s.accounts, eq(s.accounts.id, s.journalLines.accountId)).where(eq(s.journalLines.journalId, journalId));
  const out: Record<string, string> = {};
  for (const r of rows) out[r.code] = D(out[r.code] ?? 0).plus(r.dr).minus(r.cr).toFixed(2);
  return out;
}

export const total = (xs: (string | number)[]) => sum(xs).toFixed(2);

/** Posts approved manual journals written as [account code, signed amount, segments?]. */
export const poster = (t: Awaited<ReturnType<typeof setup>>) => async (journalDate: string, lines: [string, number, { departmentId?: number }?][], extra: { projectId?: number; description?: string } = {}) => {
  const ls = await Promise.all(lines.map(async ([code, v, seg]) => ({ accountId: (await t.account(code)).id, [v > 0 ? "debit" : "credit"]: Math.abs(v).toFixed(2), ...seg })));
  const j = (await createJournal(t.accountant, { journalDate, description: "Posted by a test", ...extra, lines: ls }))!;
  await submitJournal(t.accountant, j.id); await approveJournal(t.approver, j.id); await postJournal(t.accountant, j.id); return j.id;
};