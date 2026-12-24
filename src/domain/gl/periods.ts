import { and, eq, gte, isNull, lte, inArray } from "drizzle-orm";
import { closeTasks, fiscalYears, periods, taxPeriods } from "@/db/schema";
import type { Tx } from "@/db/client";
import type { Ctx } from "../core/context";
import { DomainError, assert } from "../core/errors";
import { audit } from "../core/audit";
import { requirePermission } from "../core/permissions";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/**
 * Create a fiscal year of 12 monthly periods. Default Pakistan year: 1 July – 30 June.
 * The tax year is the calendar year in which the fiscal year ends (FY Jul 2026–Jun 2027 = TY2027).
 */
export async function createFiscalYear(tx: Tx, companyId: number, startYear: number, startMonth = 7) {
  const endMonth = ((startMonth + 10) % 12) + 1;
  const endYear = startMonth === 1 ? startYear : startYear + 1;
  const taxYear = endYear;
  const [fy] = await tx.insert(fiscalYears).values({
    companyId, code: `FY${taxYear}`, taxYear,
    startDate: iso(startYear, startMonth, 1), endDate: iso(endYear, endMonth, lastDay(endYear, endMonth)),
  }).returning();
  const rows = [];
  for (let i = 0; i < 12; i++) {
    const m0 = startMonth - 1 + i;
    const y = startYear + Math.floor(m0 / 12);
    const m = (m0 % 12) + 1;
    rows.push({
      companyId, fiscalYearId: fy.id, code: iso(y, m, 1).slice(0, 7), name: `${MONTHS[m - 1]} ${y}`,
      startDate: iso(y, m, 1), endDate: iso(y, m, lastDay(y, m)),
    });
  }
  const ps = await tx.insert(periods).values(rows).returning();
  return { fiscalYear: fy, periods: ps };
}

export async function periodForDate(tx: Tx, companyId: number, date: string) {
  const [p] = await tx.select().from(periods)
    .where(and(eq(periods.companyId, companyId), lte(periods.startDate, date), gte(periods.endDate, date)));
  if (!p) throw new DomainError(`No accounting period exists for ${date}. An administrator can add the year in Open and close periods.`, "no_period");
  return p;
}

export async function fiscalYearForDate(tx: Tx, companyId: number, date: string) {
  const [fy] = await tx.select().from(fiscalYears)
    .where(and(eq(fiscalYears.companyId, companyId), lte(fiscalYears.startDate, date), gte(fiscalYears.endDate, date)));
  if (!fy) throw new DomainError(`No fiscal year covers ${date}.`, "no_period");
  return fy;
}

export async function openPeriodForDate(tx: Tx, companyId: number, date: string) {
  const p = await periodForDate(tx, companyId, date);
  if (p.status !== "open") throw new DomainError(`Period ${p.name} is closed. Posting on ${date} is not allowed.`, "period_closed");
  return p;
}

export async function closePeriod(ctx: Ctx, periodId: number) {
  requirePermission(ctx, "period.close");
  return ctx.db.transaction(async (tx) => {
    const [p] = await tx.select().from(periods).where(and(eq(periods.id, periodId), eq(periods.companyId, ctx.companyId)));
    assert(p, "Period not found");
    assert(p.status === "open", `Period ${p.name} is already closed.`);
    // Once a month-end close has been started for the month, its tasks have to be finished first.
    const left = await tx.select({ title: closeTasks.title }).from(closeTasks).where(and(eq(closeTasks.companyId, ctx.companyId), eq(closeTasks.periodId, periodId), isNull(closeTasks.doneAt)));
    assert(!left.length, `The month-end close of ${p.name} has ${left.length} task(s) left: ${left.slice(0, 3).map((t) => t.title).join(", ")}${left.length > 3 ? "…" : ""}.`);
    await tx.update(periods).set({ status: "closed" }).where(eq(periods.id, periodId));
    await audit(tx, ctx, { entity: "period", entityId: periodId, action: "close", oldValues: { status: "open" }, newValues: { status: "closed" } });
  });
}

/** Controlled reopen with a logged reason (PDF §10.3). */
export async function reopenPeriod(ctx: Ctx, periodId: number, reason: string) {
  requirePermission(ctx, "period.reopen");
  assert(reason && reason.trim().length >= 10, "A reason of at least 10 characters is required to reopen a period.");
  return ctx.db.transaction(async (tx) => {
    const [p] = await tx.select().from(periods).where(and(eq(periods.id, periodId), eq(periods.companyId, ctx.companyId)));
    assert(p, "Period not found");
    assert(p.status === "closed", `Period ${p.name} is already open.`);
    await tx.update(periods).set({ status: "open" }).where(eq(periods.id, periodId));
    await audit(tx, ctx, { entity: "period", entityId: periodId, action: "reopen", oldValues: { status: "closed" }, newValues: { status: "open" }, reason });
  });
}

// ───────────── Tax periods (per jurisdiction) ─────────────
type TaxJurisdiction = "FBR" | "SRB" | "PRA" | "KPRA" | "BRA" | "ICT";
const FLOW = ["open", "in_preparation", "filed", "locked"] as const;
type TaxPeriodStatus = (typeof FLOW)[number];

export async function getTaxPeriodStatus(tx: Tx, companyId: number, periodId: number, j: TaxJurisdiction): Promise<TaxPeriodStatus> {
  const [tp] = await tx.select().from(taxPeriods)
    .where(and(eq(taxPeriods.companyId, companyId), eq(taxPeriods.periodId, periodId), eq(taxPeriods.jurisdiction, j)));
  return (tp?.status ?? "open") as TaxPeriodStatus;
}

/** Documents with tax for a jurisdiction cannot be posted into a filed/locked tax period (PDF §12.3). */
export async function assertTaxPeriodsOpen(tx: Tx, companyId: number, periodId: number, js: TaxJurisdiction[]) {
  if (!js.length) return;
  const rows = await tx.select().from(taxPeriods).where(and(
    eq(taxPeriods.companyId, companyId), eq(taxPeriods.periodId, periodId), inArray(taxPeriods.jurisdiction, js)));
  const blocked = rows.filter((r) => r.status === "filed" || r.status === "locked");
  if (blocked.length) {
    throw new DomainError(
      `The ${blocked.map((b) => b.jurisdiction).join(", ")} sales tax period is ${blocked[0].status}. ` +
      `Record this as an adjustment in a later open period.`, "tax_period_locked");
  }
}

/** Reopen a filed or locked return for amendment. Only runs from an approved request (approvals.ts). */
export async function unlockTaxPeriod(ctx: Ctx, periodId: number, j: TaxJurisdiction, reason: string) {
  requirePermission(ctx, "approval.decide");
  return ctx.db.transaction(async (tx) => {
    const from = await getTaxPeriodStatus(tx, ctx.companyId, periodId, j);
    assert(from === "filed" || from === "locked", `The ${j} return is ${from.replace("_", " ")}, so there is nothing to unlock.`);
    await tx.update(taxPeriods).set({ status: "in_preparation" })
      .where(and(eq(taxPeriods.companyId, ctx.companyId), eq(taxPeriods.periodId, periodId), eq(taxPeriods.jurisdiction, j)));
    await audit(tx, ctx, { entity: "tax_period", entityId: periodId, action: "unlock", oldValues: { jurisdiction: j, status: from }, newValues: { jurisdiction: j, status: "in_preparation" }, reason });
  });
}

export async function advanceTaxPeriod(ctx: Ctx, periodId: number, j: TaxJurisdiction, to: TaxPeriodStatus, cprNo?: string) {
  requirePermission(ctx, "tax.file");
  return ctx.db.transaction(async (tx) => {
    const from = await getTaxPeriodStatus(tx, ctx.companyId, periodId, j);
    const ok = FLOW.indexOf(to) === FLOW.indexOf(from) + 1 || (from === "in_preparation" && to === "open");
    assert(ok, `A ${j} tax period cannot move from ${from} to ${to}.`);
    if (to === "filed") assert(cprNo && cprNo.trim(), "Enter the payment challan (CPR) number to mark the return filed.");
    await tx.insert(taxPeriods).values({ companyId: ctx.companyId, periodId, jurisdiction: j, status: to, cprNo: cprNo ?? null })
      .onConflictDoUpdate({
        target: [taxPeriods.companyId, taxPeriods.periodId, taxPeriods.jurisdiction],
        set: { status: to, ...(cprNo ? { cprNo } : {}), ...(to === "filed" ? { filedAt: new Date(), filedBy: ctx.userId } : {}) },
      });
    await audit(tx, ctx, { entity: "tax_period", entityId: periodId, action: `status:${to}`, oldValues: { jurisdiction: j, status: from }, newValues: { jurisdiction: j, status: to, cprNo } });
  });
}
