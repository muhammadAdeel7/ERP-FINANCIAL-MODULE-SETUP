/**
 * Manual tax. The engine always calculates tax first; a user may then type a different amount for a
 * tax line (e.g. the supplier's invoice shows a rounding difference, or a special rate the master data
 * does not have yet). Each change needs a reason, keeps the engine's figure alongside, and is logged.
 */
import { DomainError } from "../core/errors";
import { D, round2 } from "../money";
import type { TaxLineResult } from "./engine";

export type TaxOverrides = Record<string, string>;
export const overrideKey = (lineNo: number, code: string) => `${lineNo}:${code}`;

export type AdjustedTax = TaxLineResult & { autoAmount: string; overridden: boolean };

export function applyTaxOverrides<T extends { taxes: TaxLineResult[]; notes: string[] }>(
  perLine: T[], overrides: TaxOverrides | null | undefined, reason: string | null | undefined,
): (Omit<T, "taxes"> & { taxes: AdjustedTax[] })[] {
  const o = overrides ?? {};
  const keys = Object.keys(o);
  if (keys.length && !(reason && reason.trim().length >= 5)) {
    throw new DomainError("Give a reason (at least 5 characters) for changing the calculated tax.", "tax");
  }
  const used = new Set<string>();
  const out = perLine.map((p, i) => ({
    ...p,
    taxes: p.taxes.map((t): AdjustedTax => {
      const k = overrideKey(i + 1, t.taxCode.code);
      const typed = o[k];
      if (typed == null || typed === "") return { ...t, autoAmount: t.amount, overridden: false };
      let amt; try { amt = D(typed); } catch { amt = D(-1); }
      if (!amt.isFinite() || amt.lt(0)) throw new DomainError(`Line ${i + 1}: the ${t.taxCode.code} amount must be zero or more.`, "tax");
      used.add(k);
      const amount = round2(amt).toFixed(2);
      if (amount === t.amount) return { ...t, autoAmount: t.amount, overridden: false };
      return { ...t, amount, autoAmount: t.amount, overridden: true, reasons: [...t.reasons, `Changed by hand from ${t.amount}: ${reason!.trim()}`] };
    }),
  }));
  // Lines or tax codes that changed since the override was typed: drop the stale figure and say so.
  for (const k of keys) if (!used.has(k)) out[0]?.notes.push(`Manual tax for line ${k.split(":")[0]} (${k.split(":")[1]}) no longer applies and was ignored.`);
  return out;
}

/** Keep only overrides that differ from the engine (so "automatic" stays the default). */
export function effectiveOverrides(perLine: { taxes: AdjustedTax[] }[]): TaxOverrides | null {
  const o: TaxOverrides = {};
  perLine.forEach((p, i) => p.taxes.forEach((t) => { if (t.overridden) o[overrideKey(i + 1, t.taxCode.code)] = t.amount; }));
  return Object.keys(o).length ? o : null;
}
