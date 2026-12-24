/**
 * Pay arithmetic, kept apart from the database so it can be checked by hand.
 *   Part months   calendar days: pay × days paid ÷ days in the month
 *   Salary tax    section 149: the year's tax on pay so far, this month and the months ahead, less tax already taken, spread over the months left
 *   EOBI          a percentage of the notified wage, by days employed, whatever the salary
 *   SESSI         a percentage of pay up to the wage limit, paid by the employer
 *   Provident     a percentage of basic pay, from the employee and from the employer
 *   Gratuity      one month's basic for each year, set aside monthly (basic ÷ 12)
 */
import type { SlipCalc, SlipInputs, TaxSlab } from "@/db/schema";
import { D, pct, round2, sum, type Decimal } from "../money";
import { daysBetween, daysInMonth } from "../core/dates";

export type Component = { id: number; name: string; kind: string; tax: string; accountId: number };
export type Salary = { effectiveFrom: string; basic: string; items: { componentId: number; amount: string }[] };
export type Person = { joinDate: string; leaveDate: string | null; eobi: boolean; sessi: boolean; pfEmployee: string; pfEmployer: string; gratuity: boolean; openingYear: number | null; openingTaxable: string; openingTax: string };
export type Rates = { slabs: TaxSlab[]; eobiWage: string | null; eobiEmployer: string; eobiEmployee: string; sessiRate: string; sessiLimit: string | null };

export const monthDays = (month: string) => { const [y, m] = month.split("-").map(Number); return daysInMonth(y, m); };
export const monthStart = (month: string) => `${month}-01`;
export const monthLast = (month: string) => `${month}-${monthDays(month)}`;
/** The tax year runs July to June and is named after the year it ends in. */
export const taxYearOf = (month: string) => { const [y, m] = month.split("-").map(Number); return m >= 7 ? y + 1 : y; };
export const nextMonth = (month: string) => { const [y, m] = month.split("-").map(Number); return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`; };

/** Days of the month between joining and leaving. */
export function employedDays(p: Pick<Person, "joinDate" | "leaveDate">, month: string) {
  const from = p.joinDate > monthStart(month) ? p.joinDate : monthStart(month), to = p.leaveDate && p.leaveDate < monthLast(month) ? p.leaveDate : monthLast(month);
  return Math.max(0, daysBetween(from, to) + 1);
}
export const salaryIn = <T extends { effectiveFrom: string }>(all: T[], month: string) => all.filter((s) => s.effectiveFrom <= monthLast(month)).sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0];

/** A year's salary tax from the slabs: the fixed amount, plus the rate on what is over the slab's start. */
export function yearTax(annual: Decimal, slabs: TaxSlab[]) {
  const s = slabs.filter((x) => annual.gt(x.over)).sort((a, b) => D(b.over).cmp(a.over))[0];
  return s ? D(s.fixed).plus(annual.minus(s.over).times(s.rate).div(100)) : D(0);
}

type Earned = { componentId: number | null; name: string; tax: string; accountId: number | null; amount: Decimal };
/** Everything earned in a month. Regular pay follows the days paid; one-off items are paid as entered. */
export function earned(p: Person, salaries: Salary[], comps: Map<number, Component>, month: string, unpaid: string | number = 0, extra: SlipInputs["items"] = []) {
  const s = salaryIn(salaries, month), days = D(employedDays(p, month)).minus(unpaid), part = (v: string) => round2(D(v).times(days).div(monthDays(month)));
  const lines: Earned[] = s ? [{ componentId: null, name: "Basic pay", tax: "taxable", accountId: null, amount: part(s.basic) }] : [], basic = lines[0]?.amount ?? D(0);
  for (const [items, whole] of [[s?.items ?? [], false], [extra, true]] as const) for (const i of items) {
    const c = comps.get(i.componentId); if (c?.kind === "earning") lines.push({ componentId: c.id, name: c.name, tax: c.tax, accountId: c.accountId, amount: whole ? round2(i.amount) : part(i.amount) });
  }
  const of = (t: string) => sum(lines.filter((l) => l.tax === t).map((l) => l.amount)), medical = of("medical").minus(pct(basic, 10));
  return { lines: lines.filter((l) => !l.amount.isZero()), basic, gross: sum(lines.map((l) => l.amount)), taxable: of("taxable").plus(medical.gt(0) ? medical : 0) };
}

/** This month's salary tax, in whole rupees, with the working. */
export function salaryTax(p: Person, salaries: Salary[], comps: Map<number, Component>, month: string, thisMonth: Decimal, before: { taxable: Decimal.Value; tax: Decimal.Value }, slabs: TaxSlab[]): SlipCalc {
  const year = taxYearOf(month), opening = p.openingYear === year;
  const soFar = D(before.taxable).plus(opening ? p.openingTaxable : 0), taken = D(before.tax).plus(opening ? p.openingTax : 0);
  let ahead = D(0), left = 1;
  for (let m = nextMonth(month); taxYearOf(m) === year; m = nextMonth(m)) if (employedDays(p, m) > 0) { ahead = ahead.plus(earned(p, salaries, comps, m).taxable); left++; }
  const annual = soFar.plus(thisMonth).plus(ahead), annualTax = yearTax(annual, slabs), due = annualTax.minus(taken).div(left).toDecimalPlaces(0);
  return { taxYear: year, earned: soFar.toFixed(2), ahead: ahead.toFixed(2), annual: annual.toFixed(2), annualTax: annualTax.toFixed(2), taxSoFar: taken.toFixed(2), monthsLeft: left, tax: (due.gt(0) ? due : D(0)).toFixed(2) };
}

export function contributions(p: Person, r: Rates, month: string, basic: Decimal, gross: Decimal) {
  const days = D(employedDays(p, month)).div(monthDays(month)), eobi = (rate: string) => (p.eobi ? round2(D(r.eobiWage).times(rate).div(100).times(days)) : D(0));
  const wage = p.sessi && r.sessiLimit && gross.gt(r.sessiLimit) ? D(r.sessiLimit) : gross;
  return { eobiEmployee: eobi(r.eobiEmployee), eobiEmployer: eobi(r.eobiEmployer), sessi: p.sessi ? pct(wage, r.sessiRate) : D(0), pfEmployee: pct(basic, p.pfEmployee), pfEmployer: pct(basic, p.pfEmployer), gratuity: p.gratuity ? round2(basic.div(12)) : D(0) };
}
