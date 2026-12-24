/**
 * Deferred tax (IAS 12): the tax effect of timing differences between the books and the tax return. Worked out for fixed
 * assets (book value against tax written-down value) and provisions that are only deductible when paid. Posting moves
 * the balance sheet to the new figure. Unused losses and special regimes are for your tax adviser to add by journal.
 */
import { and, eq, ne } from "drizzle-orm";
import { assetCategories, fixedAssets } from "@/db/schema";
import type { Ctx } from "../core/context";
import { assert } from "../core/errors";
import { audit } from "../core/audit";
import { requirePermission } from "../core/permissions";
import { isDate } from "../core/dates";
import { inTx, within } from "../core/tx";
import { D, round2, sum } from "../money";
import { trialBalance } from "../reports";
import { taxCosts, taxWdv } from "../fa/assets";
import { postSystemJournal } from "../gl/journals";
import { signed } from "../inv/stock";

const PROVISIONS: Record<string, string> = { "1110": "Allowance for doubtful debts", "1350": "Inventory write-downs" }, ASSET = "1280", LIABILITY = "2520", EXPENSE = "8020";
export async function deferredTax(ctx: Ctx, asOf: string, rate: string) {
  assert(isDate(asOf), "Enter the date."); const r = D(rate || 0); assert(r.gt(0) && r.lt(100), "Enter the tax rate as a percentage, for example 29.");
  const tb = (await trialBalance(ctx, "1900-01-01", asOf)).lines, bal = (c: string) => D(tb.find((l) => l.code === c)?.closing ?? 0);
  const assets = await ctx.db.select({ a: fixedAssets, taxRate: assetCategories.taxRate }).from(fixedAssets).innerJoin(assetCategories, eq(assetCategories.id, fixedAssets.categoryId)).where(and(eq(fixedAssets.companyId, ctx.companyId), ne(fixedAssets.status, "retired"))), taxCost = await taxCosts(ctx); let book = D(0), tax = D(0);
  // Land and other assets with no tax rate have no timing difference; revaluation does not change the tax cost.
  for (const { a, taxRate } of assets) if (taxRate && a.inServiceDate <= asOf) { book = book.plus(D(a.cost).minus(a.accumulatedDepr)); tax = tax.plus(taxWdv(taxCost(a), taxRate, a.inServiceDate, asOf).wdvClosing); }
  const rows = [{ label: "Fixed assets", book, tax, difference: book.minus(tax) }, ...Object.entries(PROVISIONS).map(([c, label]) => ({ label, book: bal(c), tax: D(0), difference: bal(c) })), ...tb.filter((l) => l.class === "liability" && /gratuity|leave encash/i.test(l.name)).map((l) => ({ label: l.name, book: D(l.closing), tax: D(0), difference: D(l.closing) }))].map((x) => ({ ...x, effect: round2(x.difference.times(r).div(100)) }));
  const needed = sum(rows.map((x) => x.effect)), held = bal(ASSET).plus(bal(LIABILITY)).neg();
  return { asOf, rate: r.toString(), rows: rows.map((x) => ({ label: x.label, book: x.book.toFixed(2), tax: x.tax.toFixed(2), difference: x.difference.toFixed(2), effect: x.effect.toFixed(2) })), needed: needed.toFixed(2), held: held.toFixed(2), change: needed.minus(held).toFixed(2), assetNow: bal(ASSET).toFixed(2), liabilityNow: bal(LIABILITY).toFixed(2) };
}
/** Bring 1280 / 2520 to the figure worked out, with the difference in 8020. Uses the book values of today, so post it at the end of a period just depreciated. */
export async function postDeferredTax(ctx: Ctx, asOf: string, rate: string) {
  requirePermission(ctx, "close.review");
  return inTx(ctx, async (tx) => {
    const x = await deferredTax(within(ctx, tx), asOf, rate), change = D(x.change); assert(!change.isZero(), "Deferred tax is already at the right figure."); const needed = D(x.needed), asset = needed.lt(0) ? needed.neg() : D(0), liability = needed.gt(0) ? needed : D(0), text = { description: `Deferred tax at ${asOf}, ${x.rate}%` };
    const lines = [signed(ASSET, asset.minus(x.assetNow), text), signed(LIABILITY, liability.neg().minus(x.liabilityNow), text), signed(EXPENSE, change, text)].filter((l) => !D(l.debit ?? 0).isZero() || !D(l.credit ?? 0).isZero());
    const j = await postSystemJournal(tx, ctx, { journalDate: asOf, source: "tax", description: `Deferred tax at ${asOf}`, sourceDocType: "deferred_tax", lines }); await audit(tx, ctx, { entity: "journal", entityId: j.id, action: "post", newValues: { number: j.number, deferredTax: x.needed, rate: x.rate } }); return j.id;
  });
}
