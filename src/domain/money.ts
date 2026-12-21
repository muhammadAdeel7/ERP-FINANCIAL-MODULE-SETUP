/** Exact decimal money arithmetic. Amounts travel as strings to/from Postgres NUMERIC. */
import Decimal from "decimal.js";

Decimal.set({ precision: 34, rounding: Decimal.ROUND_HALF_UP });

export { Decimal };
export type MoneyInput = Decimal.Value | null | undefined;

export const D = (v: MoneyInput): Decimal => new Decimal(v ?? 0);
/** Round to paisa (2 dp, half-up). */
export const round2 = (v: MoneyInput): Decimal => D(v).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
export const toMoney = (v: MoneyInput): string => round2(v).toFixed(2);
export const sum = (vals: MoneyInput[]): Decimal => vals.reduce<Decimal>((a, v) => a.plus(D(v)), new Decimal(0));
/** a% of base, rounded to paisa. Rates are percentages (18 = 18%). */
export const pct = (base: MoneyInput, ratePct: MoneyInput): Decimal => round2(D(base).times(D(ratePct)).dividedBy(100));

export function formatMoney(v: MoneyInput, opts: { blankZero?: boolean } = {}): string {
  const d = round2(v);
  if (opts.blankZero && d.isZero()) return "";
  const neg = d.isNegative();
  const [int, frac] = d.abs().toFixed(2).split(".");
  const grouped = int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${neg ? "(" : ""}${grouped}.${frac}${neg ? ")" : ""}`;
}
