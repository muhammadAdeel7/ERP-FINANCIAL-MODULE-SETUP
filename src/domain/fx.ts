/** Exchange rates, and month-end revaluation of foreign-currency bank accounts (IAS 21). The ledger is kept in PKR. */
import { and, desc, eq, lte } from "drizzle-orm";
import { bankAccounts, exchangeRates, fxRevaluations, journals } from "@/db/schema";
import type { Ctx } from "./core/context";
import { assert, translateDbError } from "./core/errors";
import { audit } from "./core/audit";
import { requirePermission } from "./core/permissions";
import { isDate } from "./core/dates";
import { D, round2 } from "./money";
import { postSystemJournal } from "./gl/journals";
import { trialBalance } from "./reports";

export const CURRENCIES = ["USD", "EUR", "GBP", "AED", "SAR", "CNY", "JPY", "CAD", "AUD", "CHF", "QAR", "KWD", "TRY", "INR", "SGD"];

export async function saveRate(ctx: Ctx, i: { currency: string; date: string; rate: string; source?: string | null }) {
  requirePermission(ctx, "fx.manage");
  const cur = i.currency?.trim().toUpperCase(); assert(/^[A-Z]{3}$/.test(cur) && cur !== "PKR", "Choose a foreign currency."); assert(isDate(i.date), "Enter the date of the rate.");
  assert(/^\d+(\.\d{1,6})?$/.test(i.rate ?? "") && D(i.rate).gt(0), "Enter how many rupees one unit buys, with up to 6 decimals.");
  return ctx.db.transaction(async (tx) => {
    const [old] = await tx.select().from(exchangeRates).where(and(eq(exchangeRates.companyId, ctx.companyId), eq(exchangeRates.currency, cur), eq(exchangeRates.rateDate, i.date)));
    const v = { rate: D(i.rate).toFixed(6), source: i.source || null };
    const [r] = old ? await tx.update(exchangeRates).set(v).where(eq(exchangeRates.id, old.id)).returning() : await tx.insert(exchangeRates).values({ ...v, companyId: ctx.companyId, currency: cur, rateDate: i.date, createdBy: ctx.userId }).returning();
    await audit(tx, ctx, { entity: "exchange_rate", entityId: r.id, action: old ? "update" : "create", oldValues: old, newValues: { ...r, name: `${cur} ${i.date}` } });
    return r.id;
  });
}
export const listRates = (ctx: Ctx) => ctx.db.select().from(exchangeRates).where(eq(exchangeRates.companyId, ctx.companyId)).orderBy(desc(exchangeRates.rateDate), exchangeRates.currency).limit(200);
export async function rateOn(ctx: Ctx, currency: string, date: string) {
  const [r] = await ctx.db.select().from(exchangeRates).where(and(eq(exchangeRates.companyId, ctx.companyId), eq(exchangeRates.currency, currency), lte(exchangeRates.rateDate, date))).orderBy(desc(exchangeRates.rateDate)).limit(1);
  return r ?? null;
}

export async function revalueBank(ctx: Ctx, i: { bankAccountId: number; date: string; foreignBalance: string }) {
  requirePermission(ctx, "fx.manage"); assert(isDate(i.date), "Enter the date."); assert(/^-?\d+(\.\d{1,2})?$/.test(i.foreignBalance ?? ""), "Enter the balance on the bank statement, in its own currency.");
  const [b] = await ctx.db.select().from(bankAccounts).where(and(eq(bankAccounts.id, i.bankAccountId || 0), eq(bankAccounts.companyId, ctx.companyId)));
  assert(b && b.currency !== "PKR", "Choose a foreign-currency bank account.");
  const r = await rateOn(ctx, b.currency, i.date); assert(r, `Enter a ${b.currency} exchange rate on or before ${i.date} first.`);
  try {
    return await ctx.db.transaction(async (tx) => {
      const book = D((await trialBalance({ ...ctx, db: tx as unknown as Ctx["db"] }, "1900-01-01", i.date)).lines.find((l) => l.id === b.glAccountId)?.closing);
      const diff = round2(D(i.foreignBalance).times(r.rate)).minus(book); assert(!diff.isZero(), "The ledger already shows this value: nothing to post.");
      const [v] = await tx.insert(fxRevaluations).values({ companyId: ctx.companyId, bankAccountId: b.id, asOf: i.date, currency: b.currency, foreignBalance: D(i.foreignBalance).toFixed(2), rate: r.rate, bookBefore: book.toFixed(2), difference: diff.toFixed(2), createdBy: ctx.userId }).returning();
      const a = diff.abs().toFixed(2);
      const j = await postSystemJournal(tx, ctx, { journalDate: i.date, source: "fx", description: `Revaluation of ${b.name}: ${b.currency} ${D(i.foreignBalance).toFixed(2)} at ${D(r.rate).toString()}`, sourceDocType: "fx_revaluation", sourceDocId: v.id,
        lines: diff.gt(0) ? [{ accountId: b.glAccountId, debit: a }, { accountCode: "7020", credit: a }] : [{ accountCode: "7120", debit: a }, { accountId: b.glAccountId, credit: a }] });
      await tx.update(fxRevaluations).set({ journalId: j.id }).where(eq(fxRevaluations.id, v.id));
      await audit(tx, ctx, { entity: "fx_revaluation", entityId: v.id, action: "post", newValues: { name: b.name, amount: diff.toFixed(2), journal: j.number } });
      return { journalId: j.id, difference: diff.toFixed(2) };
    });
  } catch (e) { translateDbError(e); }
}
export const listRevaluations = (ctx: Ctx) => ctx.db.select({ v: fxRevaluations, bank: bankAccounts.name, journal: journals.number }).from(fxRevaluations).innerJoin(bankAccounts, eq(bankAccounts.id, fxRevaluations.bankAccountId)).leftJoin(journals, eq(journals.id, fxRevaluations.journalId))
  .where(eq(fxRevaluations.companyId, ctx.companyId)).orderBy(desc(fxRevaluations.id));
