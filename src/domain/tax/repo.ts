import { and, asc, desc, eq } from "drizzle-orm";
import { taxCodes, whtCategories, whtRates } from "@/db/schema";
import type { Tx } from "@/db/client";
import type { Ctx } from "../core/context";
import { assert } from "../core/errors";
import { audit } from "../core/audit";
import { requirePermission } from "../core/permissions";
import { D } from "../money";
import type { TaxCodeRow, WhtCategoryRow, WhtRateRow } from "./engine";

export async function loadTaxCodes(tx: Tx, companyId: number): Promise<TaxCodeRow[]> {
  const rows = await tx.select().from(taxCodes).where(eq(taxCodes.companyId, companyId)).orderBy(asc(taxCodes.code), desc(taxCodes.version));
  return rows as TaxCodeRow[];
}

export async function loadWht(tx: Tx, companyId: number, categoryId: number): Promise<{ category: WhtCategoryRow; rates: WhtRateRow[] }> {
  const [category] = await tx.select().from(whtCategories).where(and(eq(whtCategories.id, categoryId), eq(whtCategories.companyId, companyId)));
  assert(category, "Withholding category not found.");
  const rates = await tx.select().from(whtRates).where(eq(whtRates.categoryId, categoryId));
  return { category: category as WhtCategoryRow, rates: rates as WhtRateRow[] };
}

/**
 * Change a rate without touching history (PDF §4.1 "versioned rates table"): the current version is
 * end-dated the day before `effectiveFrom` and a new version is inserted. Posted tax lines keep
 * referencing the version they were calculated with.
 */
export async function newTaxCodeVersion(ctx: Ctx, code: string, change: { rate: string; effectiveFrom: string; legalRef?: string; name?: string; inputCreditable?: boolean }) {
  requirePermission(ctx, "tax.configure");
  assert(D(change.rate).gte(0) && D(change.rate).lte(100), "Rate must be between 0 and 100.");
  return ctx.db.transaction(async (tx) => {
    const [cur] = await tx.select().from(taxCodes)
      .where(and(eq(taxCodes.companyId, ctx.companyId), eq(taxCodes.code, code))).orderBy(desc(taxCodes.version)).limit(1);
    assert(cur, `Tax code ${code} not found.`);
    assert(change.effectiveFrom > cur.effectiveFrom, `The new version must start after ${cur.effectiveFrom}.`);
    const dayBefore = new Date(Date.parse(change.effectiveFrom + "T00:00:00Z") - 86400000).toISOString().slice(0, 10);
    await tx.update(taxCodes).set({ effectiveTo: dayBefore }).where(eq(taxCodes.id, cur.id));
    const { id: _id, ...rest } = cur;
    const [next] = await tx.insert(taxCodes).values({
      ...rest, version: cur.version + 1, rate: D(change.rate).toFixed(4), effectiveFrom: change.effectiveFrom, effectiveTo: null,
      legalRef: change.legalRef ?? cur.legalRef, name: change.name ?? cur.name, inputCreditable: change.inputCreditable ?? cur.inputCreditable,
    }).returning();
    await audit(tx, ctx, { entity: "tax_code", entityId: next.id, action: "new_version",
      oldValues: { code, version: cur.version, rate: cur.rate, effectiveTo: dayBefore },
      newValues: { code, version: next.version, rate: next.rate, effectiveFrom: next.effectiveFrom } });
    return next;
  });
}
