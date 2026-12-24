/**
 * Pure schedule arithmetic: no database. Rounded to paisa on every line, with the last line absorbing
 * the rounding so each schedule closes to exactly zero.
 */
import { D, Decimal, round2 } from "../money";
import { addMonths, monthEnd, plusDays } from "../core/dates";

export interface Row { dueDate: string; payment: string; principal: string; interest: string; depreciation: string; balance: string }
const f = (d: Decimal) => d.toFixed(2);
const row = (dueDate: string, v: Partial<Record<"payment" | "principal" | "interest" | "depreciation" | "balance", Decimal>>): Row => ({
  dueDate, payment: f(v.payment ?? D(0)), principal: f(v.principal ?? D(0)), interest: f(v.interest ?? D(0)), depreciation: f(v.depreciation ?? D(0)), balance: f(v.balance ?? D(0)),
});
const monthly = (annualRate: string | number) => D(annualRate).div(1200);

/** Equal amounts at each month end; the last month takes the rounding. */
export function straightLine(amount: string, start: string, months: number): Row[] {
  const each = round2(D(amount).div(months));
  let left = D(amount);
  return Array.from({ length: months }, (_, i) => {
    const part = i === months - 1 ? left : each;
    left = left.minus(part);
    return row(monthEnd(addMonths(start.slice(0, 8) + "01", i)), { principal: part, balance: left });
  });
}

export type LoanMethod = "emi" | "equal_principal" | "bullet";
export function loanRows(amount: string, annualRate: string, start: string, months: number, method: LoanMethod): Row[] {
  const r = monthly(annualRate), P = D(amount);
  const emi = r.isZero() ? round2(P.div(months)) : round2(P.times(r).div(D(1).minus(D(1).plus(r).pow(-months))));
  let bal = P;
  return Array.from({ length: months }, (_, i) => {
    const last = i === months - 1, interest = round2(bal.times(r));
    const principal = last ? bal : method === "bullet" ? D(0) : method === "equal_principal" ? round2(P.div(months)) : emi.minus(interest);
    bal = bal.minus(principal);
    return row(addMonths(start, i + 1), { payment: principal.plus(interest), principal, interest, balance: bal });
  });
}

export interface LeaseTerms { payment: string; months: number; annualRate: string; start: string; timing: "advance" | "arrears"; escalation?: string; directCosts?: string }
/** Rent for month i (0-based), raised by a fixed percentage every 12 months. */
export const leasePayment = (t: LeaseTerms, i: number) => round2(D(t.payment).times(D(1).plus(D(t.escalation || 0).div(100)).pow(Math.floor(i / 12))));

/** IFRS 16: liability = present value of the payments; asset = liability + direct costs, depreciated straight-line. */
export function leaseSchedule(t: LeaseTerms) {
  const r = monthly(t.annualRate), n = t.months;
  const pays = Array.from({ length: n }, (_, i) => leasePayment(t, i));
  const liability = round2(pays.reduce((a, p, i) => a.plus(p.div(D(1).plus(r).pow(t.timing === "advance" ? i : i + 1))), D(0)));
  const asset = liability.plus(t.directCosts || 0);
  const dep = round2(asset.div(n));
  let bal = liability, nbv = asset;
  const rows: Row[] = [];
  for (let i = 0; i < n; i++) {
    const depreciation = i === n - 1 ? nbv : dep;
    nbv = nbv.minus(depreciation);
    const end = plusDays(addMonths(t.start, i + 1), -1);
    if (t.timing === "advance") {
      bal = bal.minus(pays[i]);
      rows.push(row(addMonths(t.start, i), { payment: pays[i], principal: pays[i], balance: bal }));
      // The accrual just before the final payment brings the liability to exactly that payment.
      const interest = i === n - 1 ? D(0) : i === n - 2 ? pays[n - 1].minus(bal) : round2(bal.times(r));
      bal = bal.plus(interest);
      rows.push(row(end, { interest, depreciation, balance: bal }));
    } else {
      const interest = i === n - 1 ? pays[i].minus(bal) : round2(bal.times(r));
      const principal = pays[i].minus(interest);
      bal = bal.minus(principal);
      rows.push(row(end, { payment: pays[i], principal, interest, depreciation, balance: bal }));
    }
  }
  return { liability: f(liability), asset: f(asset), rows, totalPayments: f(pays.reduce((a, p) => a.plus(p), D(0))) };
}

/** Term deposit: profit accrues monthly on simple interest and is received with the principal at maturity. */
export function depositRows(amount: string, annualRate: string, start: string, months: number): Row[] {
  const each = round2(D(amount).times(monthly(annualRate)));
  return Array.from({ length: months }, (_, i) => row(addMonths(start, i + 1), {
    interest: each, balance: i === months - 1 ? D(0) : D(amount),
    payment: i === months - 1 ? D(amount).plus(each.times(months)) : D(0), principal: i === months - 1 ? D(amount) : D(0),
  }));
}
