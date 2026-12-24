/** Checks over what has been posted: unusual journals for a person to look at. A hit is a question, not proof of anything wrong. */
import { and, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { approvalRules, apPayments, journalLines, journals, users } from "@/db/schema";
import type { Ctx } from "./core/context";
import { D, formatMoney } from "./money";
import { postedFilter } from "./gl/journals";

export type Exception = { check: string; why: string; number: string; href: string; date: string; amount: string; by: string };
export async function controlChecks(ctx: Ctx, from: string, to: string): Promise<Exception[]> {
  const out: Exception[] = [], names = new Map((await ctx.db.select({ id: users.id, name: users.name }).from(users).where(eq(users.companyId, ctx.companyId))).map((u) => [u.id, u.name])), limits = await ctx.db.select().from(approvalRules).where(and(eq(approvalRules.companyId, ctx.companyId), eq(approvalRules.isActive, true), eq(approvalRules.kind, "level")));
  const js = await ctx.db.select({ id: journals.id, number: journals.number, date: journals.journalDate, createdAt: journals.createdAt, by: journals.createdBy, text: journals.description, total: sql<string>`(select coalesce(sum(debit), 0) from journal_lines where journal_id = journals.id)`, shape: sql<string>`(select string_agg(account_id || ':' || debit || ':' || credit, ',' order by account_id, debit, credit) from journal_lines where journal_id = journals.id)` }).from(journals).where(and(eq(journals.companyId, ctx.companyId), postedFilter(), inArray(journals.source, ["manual", "opening"]), gte(journals.journalDate, from), lte(journals.journalDate, to))).orderBy(journals.journalDate, journals.id);
  const seen = new Map<string, string>();
  for (const j of js) {
    const add = (check: string, why: string) => out.push({ check, why, number: j.number, href: `/gl/journals/${j.id}`, date: j.date, amount: j.total, by: names.get(j.by) ?? "" }), day = new Date(j.date + "T00:00:00Z").getUTCDay(), late = Math.round((j.createdAt.getTime() - Date.parse(j.date)) / 86400000);
    if (day === 0) add("Dated on a Sunday", "The office is normally closed"); if (late > 45) add("Entered long after its date", `Entered ${late} days later`);
    if (D(j.total).gte(100000) && D(j.total).mod(100000).isZero()) add("Round amount", "A whole number of lakhs is often an estimate"); if ((j.text ?? "").trim().length < 8) add("Little explanation", "The description says almost nothing");
    const key = `${j.date.slice(0, 7)}|${j.shape}`, twin = seen.get(key); if (twin) add("Possible duplicate", `Same accounts and amounts as ${twin} in the same month`); else seen.set(key, j.number);
    for (const r of limits.filter((l) => l.document === "journal" && D(l.amount).gt(0))) if (D(j.total).lt(r.amount) && D(j.total).gte(D(r.amount).times(0.95))) add("Just below an approval limit", `The limit is Rs ${formatMoney(r.amount)}`);
  }
  const pays = await ctx.db.select().from(apPayments).where(and(eq(apPayments.companyId, ctx.companyId), eq(apPayments.status, "posted"), gte(apPayments.paymentDate, from), lte(apPayments.paymentDate, to))).orderBy(apPayments.id), paid = new Map<string, string>();
  for (const p of pays) {
    const add = (check: string, why: string) => out.push({ check, why, number: p.number, href: `/ap/payments/${p.id}`, date: p.paymentDate, amount: p.netAmount, by: names.get(p.createdBy) ?? "" }), key = `${p.vendorId}|${p.netAmount}|${p.paymentDate}`, twin = paid.get(key); if (twin) add("Possible duplicate payment", `Same supplier, amount and date as ${twin}`); else paid.set(key, p.number);
    for (const r of limits.filter((l) => l.document === "payment" && D(l.amount).gt(0))) if (D(p.grossAmount).lt(r.amount) && D(p.grossAmount).gte(D(r.amount).times(0.95))) add("Just below an approval limit", `The limit is Rs ${formatMoney(r.amount)}`);
  }
  return out;
}
