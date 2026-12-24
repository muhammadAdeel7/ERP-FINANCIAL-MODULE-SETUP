/**
 * Schedules: anything recognised in the ledger over time from one agreement.
 *   prepaid           Dr prepaid, then Dr expense / Cr prepaid each month
 *   deferred_revenue  Cr contract liability, then Dr liability / Cr revenue each month (IFRS 15, over time)
 *   lease             right-of-use asset and liability at present value, then interest, payment, depreciation (IFRS 16)
 *   loan              borrowing, then principal and mark-up instalments
 *   deposit           placement, monthly profit accrual, maturity with tax withheld by the bank
 * The full calculation is stored when the schedule is created; "post due entries" turns due lines into journals.
 */
import { and, asc, desc, eq, inArray, isNull, lte } from "drizzle-orm";
import { accounts, bankAccounts, journals, parties, scheduleLines, schedules, type StoredLine } from "@/db/schema";
import type { Tx } from "@/db/client";
import type { Ctx } from "../core/context";
import { DomainError, assert, translateDbError } from "../core/errors";
import { audit } from "../core/audit";
import { accountByCode } from "../core/lookup";
import { nextNumber } from "../core/sequences";
import { requirePermission } from "../core/permissions";
import { addMonths, isDate, plusDays } from "../core/dates";
import { D, pct, round2, sum, type Decimal } from "../money";
import { fiscalYearForDate } from "../gl/periods";
import { postSystemJournal, type JournalLineInput } from "../gl/journals";
import { depositRows, leaseSchedule, loanRows, straightLine, type LoanMethod, type Row } from "./calc";

export type ScheduleKind = "prepaid" | "deferred_revenue" | "lease" | "loan" | "deposit";
export const KIND_LABEL: Record<ScheduleKind, string> = {
  prepaid: "Prepaid expense", deferred_revenue: "Deferred revenue", lease: "Lease", loan: "Loan", deposit: "Term deposit",
};

export interface ScheduleInput {
  kind: ScheduleKind; name: string; partyId?: number | null; reference?: string | null;
  startDate: string; months: number;
  /** Prepaid / deferred / loan / deposit: the amount. Lease: the monthly payment. */
  amount: string; annualRate?: string | null;
  departmentId?: number | null; locationId?: number | null;
  /** Prepaid: expense account. Deferred revenue: revenue account. */
  targetAccountId?: number | null;
  /** Prepaid and deferred: where the amount sits today. Blank = already in the prepaid / contract liability account. */
  sourceAccountId?: number | null;
  bankAccountId?: number | null;
  /** Loan and lease taken on before this system: keep the schedule but skip the opening journal. */
  skipOpening?: boolean;
  method?: LoanMethod; shortTerm?: boolean; timing?: "advance" | "arrears"; escalation?: string | null; directCosts?: string | null; whtRate?: string | null;
}

const ACC = {
  PREPAID: "1400", CONTRACT_LIABILITY: "2030", ROU: "1590", ROU_DEPR: "1670", LEASE: "2510", LEASE_CURRENT: "2420", LOAN: "2500", LOAN_SHORT: "2400", LOAN_CURRENT: "2410",
  DEPOSIT: "1710", PROFIT_RECEIVABLE: "1140", BANK_WHT: "1250", INTEREST_COST: "7100", INTEREST_INCOME: "7000", DEPRECIATION: "6400", OTHER_INCOME: "7040", OTHER_LOSS: "7140",
} as const;

const L = (accountId: number, side: "dr" | "cr", amount: Decimal | string, description?: string): StoredLine =>
  ({ accountId, debit: side === "dr" ? D(amount).toFixed(2) : "0.00", credit: side === "cr" ? D(amount).toFixed(2) : "0.00", description: description ?? null });
const nonZero = (ls: StoredLine[]) => ls.filter((l) => !D(l.debit).isZero() || !D(l.credit).isZero());

async function build(tx: Tx, ctx: Ctx, i: ScheduleInput) {
  const acc = async (code: string) => (await accountByCode(tx, ctx.companyId, code)).id;
  const own = async (id: number | null | undefined, what: string) => {
    assert(id, `Choose the ${what}.`);
    const [a] = await tx.select().from(accounts).where(and(eq(accounts.id, id), eq(accounts.companyId, ctx.companyId)));
    assert(a, `The ${what} was not found.`);
    assert(!a.isControl, `${a.code} ${a.name} is a control account; choose another ${what}.`);
    return a;
  };
  const bankGl = async () => {
    assert(i.bankAccountId, "Choose the bank account.");
    const [b] = await tx.select().from(bankAccounts).where(and(eq(bankAccounts.id, i.bankAccountId), eq(bankAccounts.companyId, ctx.companyId)));
    assert(b, "Bank account not found.");
    return b.glAccountId;
  };
  const rate = D(i.annualRate || 0);
  assert(rate.gte(0) && rate.lte(100), "The yearly rate must be between 0 and 100%.");

  if (i.kind === "prepaid" || i.kind === "deferred_revenue") {
    const pre = i.kind === "prepaid";
    const holding = await acc(pre ? ACC.PREPAID : ACC.CONTRACT_LIABILITY);
    const target = await own(i.targetAccountId, pre ? "expense account" : "revenue account");
    assert(pre ? ["operating_expense", "cost_of_sales", "other"].includes(target.class) : target.class === "revenue", pre ? "Choose an expense account." : "Choose a revenue account.");
    const rows = straightLine(i.amount, i.startDate, i.months);
    const source = i.sourceAccountId ? (await own(i.sourceAccountId, "account it is in now")).id : null;
    assert(source !== holding, "The amount is already in that account: leave the field blank.");
    return {
      amount: D(i.amount), rows, endDate: rows[rows.length - 1].dueDate,
      opening: source ? [L(holding, pre ? "dr" : "cr", i.amount), L(source, pre ? "cr" : "dr", i.amount)] : [],
      journal: (r: Row) => (pre ? [L(target.id, "dr", r.principal), L(holding, "cr", r.principal)] : [L(holding, "dr", r.principal), L(target.id, "cr", r.principal)]),
      terms: { targetAccountId: target.id, holdingAccountId: holding },
    };
  }
  if (i.kind === "lease") {
    const bank = await bankGl(), rou = await acc(ACC.ROU), liab = await acc(ACC.LEASE), accum = await acc(ACC.ROU_DEPR), int = await acc(ACC.INTEREST_COST), dep = await acc(ACC.DEPRECIATION);
    const timing = i.timing ?? "advance", direct = round2(i.directCosts || 0);
    assert(direct.gte(0), "Direct costs cannot be negative.");
    assert(D(i.escalation || 0).gte(0) && D(i.escalation || 0).lte(100), "The yearly increase must be between 0 and 100%.");
    const s = leaseSchedule({ payment: i.amount, months: i.months, annualRate: rate.toString(), start: i.startDate, timing, escalation: i.escalation || "0", directCosts: direct.toFixed(2) });
    return {
      amount: D(s.liability), rows: s.rows, endDate: plusDays(addMonths(i.startDate, i.months), -1),
      opening: [L(rou, "dr", s.asset, "Right-of-use asset"), L(liab, "cr", s.liability, "Lease liability at present value"), L(bank, "cr", direct, "Initial direct costs")],
      journal: (r: Row) => [
        L(int, "dr", r.interest, "Interest on lease liability"),
        ...(D(r.payment).gt(0) ? [L(liab, D(r.principal).gte(0) ? "dr" : "cr", D(r.principal).abs(), "Lease liability"), L(bank, "cr", r.payment, "Lease payment")] : [L(liab, "cr", r.interest, "Interest added to liability")]),
        L(dep, "dr", r.depreciation, "Depreciation of right-of-use asset"), L(accum, "cr", r.depreciation, "Depreciation of right-of-use asset"),
      ],
      terms: { payment: D(i.amount).toFixed(2), timing, escalation: D(i.escalation || 0).toString(), directCosts: direct.toFixed(2), asset: s.asset, totalPayments: s.totalPayments, bankGl: bank },
    };
  }
  if (i.kind === "loan") {
    const bank = await bankGl(), liab = await acc(i.shortTerm ? ACC.LOAN_SHORT : ACC.LOAN), int = await acc(ACC.INTEREST_COST), method = i.method ?? "emi";
    const rows = loanRows(i.amount, rate.toString(), i.startDate, i.months, method);
    return {
      amount: D(i.amount), rows, endDate: rows[rows.length - 1].dueDate,
      opening: [L(bank, "dr", i.amount, "Loan received"), L(liab, "cr", i.amount, "Loan received")],
      journal: (r: Row) => [L(liab, "dr", r.principal, "Principal"), L(int, "dr", r.interest, "Mark-up"), L(bank, "cr", r.payment, "Instalment")],
      terms: { method, liabilityAccountId: liab, bankGl: bank },
    };
  }
  const bank = await bankGl(), dep = await acc(ACC.DEPOSIT), recv = await acc(ACC.PROFIT_RECEIVABLE), income = await acc(ACC.INTEREST_INCOME), wht = await acc(ACC.BANK_WHT);
  const whtRate = D(i.whtRate || 0);
  assert(whtRate.gte(0) && whtRate.lt(100), "Tax withheld must be between 0 and 100%.");
  const rows = depositRows(i.amount, rate.toString(), i.startDate, i.months);
  const profit = sum(rows.map((r) => r.interest)), tax = pct(profit, whtRate);
  return {
    amount: D(i.amount), rows, endDate: rows[rows.length - 1].dueDate,
    opening: [L(dep, "dr", i.amount, "Deposit placed"), L(bank, "cr", i.amount, "Deposit placed")],
    journal: (r: Row) => [
      L(recv, "dr", r.interest, "Profit accrued"), L(income, "cr", r.interest, "Profit accrued"),
      ...(D(r.principal).gt(0) ? [L(bank, "dr", D(r.payment).minus(tax), "Deposit matured"), L(wht, "dr", tax, "Tax withheld by bank"), L(dep, "cr", i.amount, "Deposit matured"), L(recv, "cr", profit, "Profit received")] : []),
    ],
    terms: { whtRate: whtRate.toString(), profit: profit.toFixed(2), bankGl: bank },
  };
}

function check(i: ScheduleInput) {
  assert(i.kind in KIND_LABEL, "Choose what kind of schedule this is.");
  assert(i.name?.trim(), "Give it a name.");
  assert(isDate(i.startDate), "Enter the start date.");
  assert(Number.isInteger(i.months) && i.months >= 1 && i.months <= 600, "The number of months must be a whole number from 1 to 600.");
  assert(/^\d+(\.\d{1,2})?$/.test(String(i.amount ?? "").trim()) && D(i.amount).gt(0), "Enter an amount above zero.");
}

export async function previewSchedule(ctx: Ctx, input: ScheduleInput) {
  check(input);
  const b = await build(ctx.db, ctx, input);
  return { amount: b.amount.toFixed(2), rows: b.rows, endDate: b.endDate };
}

export async function createSchedule(ctx: Ctx, input: ScheduleInput) {
  requirePermission(ctx, "schedule.manage");
  check(input);
  try {
    return await ctx.db.transaction(async (tx) => {
      if (input.partyId) {
        const [p] = await tx.select({ id: parties.id }).from(parties).where(and(eq(parties.id, input.partyId), eq(parties.companyId, ctx.companyId)));
        assert(p, "Customer or supplier not found.");
      }
      const b = await build(tx, ctx, input);
      // Schedules may start in an earlier year than the books (skipOpening), so the number uses the year when known.
      const year = await fiscalYearForDate(tx, ctx.companyId, input.startDate).then((y) => y.taxYear).catch(() => Number(input.startDate.slice(0, 4)));
      const number = await nextNumber(tx, ctx.companyId, input.kind, year);
      const [s] = await tx.insert(schedules).values({
        companyId: ctx.companyId, number, kind: input.kind, name: input.name.trim(), partyId: input.partyId ?? null, reference: input.reference ?? null,
        startDate: input.startDate, endDate: b.endDate, amount: b.amount.toFixed(2), annualRate: D(input.annualRate || 0).toFixed(4),
        terms: { months: input.months, ...b.terms } as unknown as Record<string, string | number | null>, departmentId: input.departmentId ?? null, locationId: input.locationId ?? null, createdBy: ctx.userId,
      }).returning();
      const opening = nonZero(b.opening);
      if (opening.length && !input.skipOpening) {
        const j = await postSystemJournal(tx, ctx, {
          journalDate: input.startDate, source: "schedule", description: `${KIND_LABEL[input.kind]} ${number}: ${s.name}`,
          sourceDocType: "schedule", sourceDocId: s.id, sourceDocNo: number, lines: opening.map((l) => seg(l, s)),
        });
        await tx.update(schedules).set({ journalId: j.id }).where(eq(schedules.id, s.id));
      }
      await tx.insert(scheduleLines).values(b.rows.map((r, i) => ({ scheduleId: s.id, seq: i + 1, ...r, lines: nonZero(b.journal(r)) })));
      await audit(tx, ctx, { entity: "schedule", entityId: s.id, action: "create", newValues: { number, ...input } });
      return { id: s.id, number };
    });
  } catch (e) { translateDbError(e); }
}

const seg = (l: StoredLine, s: Pick<typeof schedules.$inferSelect, "departmentId" | "locationId" | "partyId">): JournalLineInput => ({ ...l, departmentId: s.departmentId, locationId: s.locationId, partyId: s.partyId });

/**
 * Post every schedule line due on or before a date, oldest first. A line that cannot be posted (its month is
 * closed, or it would pass a blocked budget) stops that schedule and is reported; the others carry on.
 */
export async function postDue(ctx: Ctx, asOf: string, scheduleId?: number) {
  requirePermission(ctx, "schedule.manage");
  assert(isDate(asOf), "Enter a date.");
  const list = await ctx.db.select().from(schedules).where(and(eq(schedules.companyId, ctx.companyId), eq(schedules.status, "active"), scheduleId ? eq(schedules.id, scheduleId) : undefined)).orderBy(asc(schedules.id));
  let posted = 0;
  const problems: string[] = [];
  for (const s of list) {
    const due = await ctx.db.select({ id: scheduleLines.id }).from(scheduleLines)
      .where(and(eq(scheduleLines.scheduleId, s.id), isNull(scheduleLines.journalId), lte(scheduleLines.dueDate, asOf))).orderBy(asc(scheduleLines.seq));
    for (const { id } of due) {
      try {
        await ctx.db.transaction(async (tx) => {
          const [l] = await tx.select().from(scheduleLines).where(eq(scheduleLines.id, id)).for("update");
          if (l.journalId) return;
          // An advance lease's closing month can be all zero apart from depreciation; a fully empty line needs no journal.
          if (l.lines.length) {
            const j = await postSystemJournal(tx, ctx, {
              journalDate: l.dueDate, source: "schedule", description: `${KIND_LABEL[s.kind]} ${s.number}: ${s.name}, entry ${l.seq}`,
              sourceDocType: "schedule", sourceDocId: s.id, sourceDocNo: s.number, lines: l.lines.map((x) => seg(x, s)),
            });
            await tx.update(scheduleLines).set({ journalId: j.id }).where(eq(scheduleLines.id, id));
            posted++;
          }
        });
      } catch (e) {
        try { translateDbError(e); } catch (d) {
          if (!(d instanceof DomainError)) throw d;
          problems.push(`${s.number}: ${d.message}`);
        }
        break;
      }
    }
    const [open] = await ctx.db.select({ id: scheduleLines.id }).from(scheduleLines).where(and(eq(scheduleLines.scheduleId, s.id), isNull(scheduleLines.journalId))).limit(1);
    if (!open) await ctx.db.update(schedules).set({ status: "completed" }).where(eq(schedules.id, s.id));
  }
  if (!posted && problems.length) throw new DomainError(problems.join(" "), "schedule");
  return { posted, problems };
}

/** What is on the books for a schedule after the lines posted so far. */
export function position(s: typeof schedules.$inferSelect, lines: (typeof scheduleLines.$inferSelect)[]) {
  const done = lines.filter((l) => l.journalId);
  return {
    balance: D(done.length ? done[done.length - 1].balance : s.amount), interest: sum(done.map((l) => l.interest)), depreciation: sum(done.map((l) => l.depreciation)),
    posted: done.length, next: s.status === "active" ? lines.find((l) => !l.journalId) ?? null : null,
  };
}

/** End a schedule early: settle or write off what is left, with any gain or loss to profit or loss. */
export async function terminateSchedule(ctx: Ctx, id: number, input: { date: string; amount?: string | null; bankAccountId?: number | null; reason: string }) {
  requirePermission(ctx, "schedule.manage");
  assert(isDate(input.date), "Enter the date it ended.");
  assert(input.reason?.trim(), "Give a reason.");
  try {
    return await ctx.db.transaction(async (tx) => {
      const [s] = await tx.select().from(schedules).where(and(eq(schedules.id, id), eq(schedules.companyId, ctx.companyId))).for("update");
      assert(s && s.status === "active", "Only an active schedule can be ended.");
      const lines = await tx.select().from(scheduleLines).where(eq(scheduleLines.scheduleId, id)).orderBy(asc(scheduleLines.seq));
      assert(input.date >= s.startDate, "It cannot end before it started.");
      assert(!lines.some((l) => !l.journalId && l.dueDate <= input.date), "Post the entries due up to that date first.");
      assert(!lines.some((l) => l.journalId && l.dueDate > input.date), "Entries after that date are already posted. Choose a later date.");
      const p = position(s, lines), acc = async (code: string) => (await accountByCode(tx, ctx.companyId, code)).id;
      const cash = round2(input.amount || (s.kind === "loan" ? p.balance : s.kind === "deposit" ? p.balance.plus(p.interest) : 0));
      assert(cash.gte(0), "The amount cannot be negative.");
      let bank = 0;
      if (cash.gt(0)) {
        const [b] = await tx.select().from(bankAccounts).where(and(eq(bankAccounts.id, input.bankAccountId ?? 0), eq(bankAccounts.companyId, ctx.companyId)));
        assert(b, "Choose the bank account the money moved through."); bank = b.glAccountId;
      }
      const jl: StoredLine[] = [];
      /** Whatever is needed to balance goes to profit or loss. */
      const settle = (gain: number, loss: number) => {
        const diff = sum(jl.map((l) => l.debit)).minus(sum(jl.map((l) => l.credit)));
        jl.push(diff.gt(0) ? L(gain, "cr", diff, "Difference on ending early") : L(loss, "dr", diff.abs(), "Difference on ending early"));
      };
      if (s.kind === "prepaid") {
        assert(cash.lte(p.balance), `The refund cannot be more than the Rs ${p.balance.toFixed(2)} left.`);
        jl.push(L(bank, "dr", cash, "Refund"), L(Number(s.terms.targetAccountId), "dr", p.balance.minus(cash), "Remaining cost"), L(Number(s.terms.holdingAccountId), "cr", p.balance));
      } else if (s.kind === "deferred_revenue") {
        assert(cash.lte(p.balance), `The refund cannot be more than the Rs ${p.balance.toFixed(2)} left.`);
        jl.push(L(Number(s.terms.holdingAccountId), "dr", p.balance), L(bank, "cr", cash, "Refund to customer"), L(Number(s.terms.targetAccountId), "cr", p.balance.minus(cash), "Remaining revenue"));
      } else if (s.kind === "lease") {
        jl.push(L(await acc(ACC.LEASE), "dr", p.balance, "Lease liability removed"), L(await acc(ACC.ROU_DEPR), "dr", p.depreciation), L(await acc(ACC.ROU), "cr", String(s.terms.asset), "Right-of-use asset removed"), L(bank, "cr", cash, "Termination payment"));
        settle(await acc(ACC.OTHER_INCOME), await acc(ACC.OTHER_LOSS));
      } else if (s.kind === "loan") {
        jl.push(L(Number(s.terms.liabilityAccountId), "dr", p.balance, "Loan settled"), L(bank, "cr", cash, "Early settlement"));
        settle(await acc(ACC.OTHER_INCOME), await acc(ACC.INTEREST_COST));
      } else {
        jl.push(L(bank, "dr", cash, "Deposit encashed"), L(await acc(ACC.DEPOSIT), "cr", p.balance), L(await acc(ACC.PROFIT_RECEIVABLE), "cr", p.interest, "Accrued profit"));
        const income = await acc(ACC.INTEREST_INCOME); settle(income, income);
      }
      const j = await postSystemJournal(tx, ctx, {
        journalDate: input.date, source: "schedule", description: `${KIND_LABEL[s.kind]} ${s.number} ended early: ${input.reason.trim()}`,
        sourceDocType: "schedule", sourceDocId: id, sourceDocNo: s.number, lines: nonZero(jl).filter((l) => l.accountId).map((l) => seg(l, s)),
      });
      await tx.update(schedules).set({ status: "terminated", closedOn: input.date, closingJournalId: j.id }).where(eq(schedules.id, id));
      await audit(tx, ctx, { entity: "schedule", entityId: id, action: "terminate", oldValues: { status: "active" }, newValues: { status: "terminated", journal: j.number }, reason: input.reason });
      return { journalId: j.id };
    });
  } catch (e) { translateDbError(e); }
}

export async function listSchedules(ctx: Ctx, kinds: ScheduleKind[], asOf: string) {
  const rows = await ctx.db.select({ s: schedules, party: parties.legalName }).from(schedules).leftJoin(parties, eq(parties.id, schedules.partyId))
    .where(and(eq(schedules.companyId, ctx.companyId), inArray(schedules.kind, kinds))).orderBy(desc(schedules.id));
  const ids = rows.map((r) => r.s.id);
  const lines = ids.length ? await ctx.db.select().from(scheduleLines).where(inArray(scheduleLines.scheduleId, ids)).orderBy(asc(scheduleLines.scheduleId), asc(scheduleLines.seq)) : [];
  return rows.map((r) => {
    const own = lines.filter((l) => l.scheduleId === r.s.id), p = position(r.s, own), live = r.s.status === "active";
    return { ...r, balance: live ? p.balance.toFixed(2) : "0.00", interest: p.interest.toFixed(2), next: p.next, total: own.length, posted: p.posted,
      due: live ? own.filter((l) => !l.journalId && l.dueDate <= asOf).length : 0, current: live ? currentPortion(own, p.balance, asOf).toFixed(2) : "0.00" };
  });
}

/** The part of a loan or lease liability that falls due within 12 months. */
function currentPortion(lines: (typeof scheduleLines.$inferSelect)[], balance: Decimal, asOf: string) {
  const year = lines.filter((l) => l.dueDate <= addMonths(asOf, 12));
  const later = year.length ? D(year[year.length - 1].balance) : balance;
  const c = balance.minus(later);
  return c.lt(0) ? D(0) : c;
}

export async function getSchedule(ctx: Ctx, id: number) {
  const [r] = await ctx.db.select({ s: schedules, party: parties.legalName }).from(schedules).leftJoin(parties, eq(parties.id, schedules.partyId)).where(and(eq(schedules.id, id), eq(schedules.companyId, ctx.companyId)));
  if (!r) return null;
  const lines = await ctx.db.select({ l: scheduleLines, journal: journals.number }).from(scheduleLines).leftJoin(journals, eq(journals.id, scheduleLines.journalId)).where(eq(scheduleLines.scheduleId, id)).orderBy(asc(scheduleLines.seq));
  const p = position(r.s, lines.map((x) => x.l));
  return { ...r, lines, position: { ...p, balance: (r.s.status === "active" ? p.balance : D(0)).toFixed(2), interest: p.interest.toFixed(2), depreciation: p.depreciation.toFixed(2) } };
}

/** Payments still to make on leases and loans, by when they fall due (IFRS 7 / IFRS 16 maturity analysis). */
export async function maturityAnalysis(ctx: Ctx, asOf: string) {
  const rows = await ctx.db.select({ kind: schedules.kind, due: scheduleLines.dueDate, payment: scheduleLines.payment }).from(scheduleLines).innerJoin(schedules, eq(schedules.id, scheduleLines.scheduleId))
    .where(and(eq(schedules.companyId, ctx.companyId), eq(schedules.status, "active"), isNull(scheduleLines.journalId), inArray(schedules.kind, ["lease", "loan"])));
  const y1 = addMonths(asOf, 12), y5 = addMonths(asOf, 60);
  return (["lease", "loan"] as const).map((kind) => {
    const mine = rows.filter((r) => r.kind === kind), f = (t: (d: string) => boolean) => sum(mine.filter((r) => t(r.due)).map((r) => r.payment)).toFixed(2);
    return { kind, within1: f((d) => d <= y1), from1to5: f((d) => d > y1 && d <= y5), after5: f((d) => d > y5), total: f(() => true) };
  });
}

/** Month-end presentation: move the part due within 12 months to current liabilities; it reverses the next day. */
export async function reclassCurrentPortion(ctx: Ctx, date: string) {
  requirePermission(ctx, "schedule.manage");
  assert(isDate(date), "Enter a date.");
  const [already] = await ctx.db.select({ n: journals.number }).from(journals).where(and(eq(journals.companyId, ctx.companyId), eq(journals.sourceDocType, "current_portion"), eq(journals.journalDate, date), eq(journals.status, "posted"), isNull(journals.reversalOfId)));
  assert(!already, `The current portion at ${date} is already posted (${already?.n}).`);
  const list = await listSchedules(ctx, ["lease", "loan"], date);
  assert(!list.some((r) => r.due > 0), "Post the entries due up to that date first.");
  const lease = sum(list.filter((r) => r.s.kind === "lease").map((r) => r.current));
  const longLoan = await accountByCode(ctx.db, ctx.companyId, ACC.LOAN);
  const loan = sum(list.filter((r) => r.s.kind === "loan" && Number(r.s.terms.liabilityAccountId) === longLoan.id).map((r) => r.current));
  assert(lease.plus(loan).gt(0), "No lease or long-term loan has an amount due within 12 months.");
  return ctx.db.transaction(async (tx) => {
    const j = await postSystemJournal(tx, ctx, {
      journalDate: date, source: "schedule", autoReverseOn: plusDays(date, 1), sourceDocType: "current_portion", description: "Current portion of leases and long-term loans",
      lines: [
        { accountCode: ACC.LEASE, debit: lease.toFixed(2) }, { accountCode: ACC.LEASE_CURRENT, credit: lease.toFixed(2) },
        { accountCode: ACC.LOAN, debit: loan.toFixed(2) }, { accountCode: ACC.LOAN_CURRENT, credit: loan.toFixed(2) },
      ],
    });
    return { journalId: j.id };
  });
}

/** Lines due but not posted, for the worklist and the close checklist. */
export async function dueCount(ctx: Ctx, asOf: string) {
  const r = await ctx.db.select({ id: scheduleLines.id }).from(scheduleLines).innerJoin(schedules, eq(schedules.id, scheduleLines.scheduleId))
    .where(and(eq(schedules.companyId, ctx.companyId), eq(schedules.status, "active"), isNull(scheduleLines.journalId), lte(scheduleLines.dueDate, asOf)));
  return r.length;
}
