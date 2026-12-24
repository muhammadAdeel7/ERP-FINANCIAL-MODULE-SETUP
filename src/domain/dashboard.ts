/** Overview figures and the live month-end compliance checklist (PDF §18). */
import { and, asc, eq, gte, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { accounts, apBills, apPayments, arInvoices, journalLines, journals, parties, periods, taxPeriods, withholdingEntries } from "@/db/schema";
import type { Ctx } from "./core/context";
import { D, sum } from "./money";
import { postedFilter } from "./gl/journals";
import { taxReconciliation } from "./reports";
import { reconciliationStatus } from "./cm/cash";
import { pendingAdditions } from "./fa/assets";
import { faDepreciationRuns, fixedAssets } from "@/db/schema";

export async function currentPeriod(ctx: Ctx, today = new Date().toISOString().slice(0, 10)) {
  const all = await ctx.db.select().from(periods).where(eq(periods.companyId, ctx.companyId)).orderBy(asc(periods.startDate));
  return all.find((p) => p.startDate <= today && p.endDate >= today) ?? all[all.length - 1];
}

async function balanceOf(ctx: Ctx, codes: string[], asOf: string) {
  const [r] = await ctx.db.select({ b: sql<string>`coalesce(sum(${journalLines.debit} - ${journalLines.credit}), 0)` })
    .from(journalLines).innerJoin(journals, eq(journals.id, journalLines.journalId)).innerJoin(accounts, eq(accounts.id, journalLines.accountId))
    .where(and(eq(journals.companyId, ctx.companyId), postedFilter(), inArray(accounts.code, codes), lte(journals.journalDate, asOf)));
  return D(r.b);
}

export async function dashboard(ctx: Ctx) {
  const p = await currentPeriod(ctx);
  const asOf = p.endDate;
  const [ar, ap, cash, outputTax] = await Promise.all([
    balanceOf(ctx, ["1100"], asOf), balanceOf(ctx, ["2010"], asOf), balanceOf(ctx, ["1010", "1020", "1030", "1040"], asOf),
    balanceOf(ctx, ["2100", "2110", "2120", "2140", "2130"], asOf),
  ]);
  const pendingJournals = await ctx.db.select({ id: journals.id }).from(journals).where(and(eq(journals.companyId, ctx.companyId), inArray(journals.status, ["pending_approval", "approved"])));
  const pendingPayments = await ctx.db.select({ id: apPayments.id }).from(apPayments).where(and(eq(apPayments.companyId, ctx.companyId), inArray(apPayments.status, ["pending_approval", "approved"])));

  const inPeriod = (col: typeof arInvoices.invoiceDate | typeof apBills.billDate) => and(gte(col, p.startDate), lte(col, p.endDate));
  const einvPending = await ctx.db.select({ number: arInvoices.number, status: arInvoices.einvoiceStatus }).from(arInvoices).where(and(
    eq(arInvoices.companyId, ctx.companyId), eq(arInvoices.status, "posted"), inArray(arInvoices.einvoiceStatus, ["pending", "rejected", "validated", "submitted"]), inPeriod(arInvoices.invoiceDate)));
  const draftInvoices = await ctx.db.select({ id: arInvoices.id }).from(arInvoices).where(and(eq(arInvoices.companyId, ctx.companyId), eq(arInvoices.status, "draft"), inPeriod(arInvoices.invoiceDate)));
  const draftBills = await ctx.db.select({ id: apBills.id }).from(apBills).where(and(eq(apBills.companyId, ctx.companyId), eq(apBills.status, "draft"), inPeriod(apBills.billDate)));
  const staleAtl = await ctx.db.select({ name: parties.legalName }).from(parties).where(and(eq(parties.companyId, ctx.companyId), eq(parties.isVendor, true), eq(parties.isActive, true),
    or(isNull(parties.atlCheckedOn), sql`${parties.atlCheckedOn} < (${p.endDate}::date - interval '31 days')`)));
  const undeposited = await ctx.db.select({ amount: withholdingEntries.amount }).from(withholdingEntries).where(and(
    eq(withholdingEntries.companyId, ctx.companyId), eq(withholdingEntries.direction, "deducted_by_us"), isNull(withholdingEntries.challanNo), lte(withholdingEntries.entryDate, p.endDate)));
  const recFbr = await taxReconciliation(ctx, p.id, "FBR");
  const recSrb = await taxReconciliation(ctx, p.id, "SRB");
  const recDiff = [...recFbr.checks, ...recSrb.checks].filter((c) => !D(c.difference).isZero());
  const tps = await ctx.db.select().from(taxPeriods).where(and(eq(taxPeriods.companyId, ctx.companyId), eq(taxPeriods.periodId, p.id)));
  const tpStatus = (j: string) => tps.find((t) => t.jurisdiction === j)?.status ?? "open";

  const bankRec = await reconciliationStatus(ctx, p.startDate, p.endDate);
  const faPending = await pendingAdditions(ctx);
  const [deprRun] = await ctx.db.select({ id: faDepreciationRuns.id }).from(faDepreciationRuns).where(and(eq(faDepreciationRuns.companyId, ctx.companyId), eq(faDepreciationRuns.periodId, p.id)));
  const [activeAssets] = await ctx.db.select({ n: sql<number>`count(*)::int` }).from(fixedAssets).where(and(eq(fixedAssets.companyId, ctx.companyId), eq(fixedAssets.status, "active"), lte(fixedAssets.inServiceDate, p.endDate)));

  type Check = { label: string; ok: boolean | null; detail: string; href?: string };
  const checklist: Check[] = [
    { label: "All invoices submitted to FBR/SRB and accepted", ok: einvPending.length === 0, detail: einvPending.length ? `${einvPending.length} invoice(s) not accepted: ${einvPending.slice(0, 4).map((e) => e.number).join(", ")}` : "No pending or rejected e-invoices", href: "/ar/invoices" },
    { label: "All vendor bills entered and suppliers' ATL status checked", ok: draftBills.length === 0 && staleAtl.length === 0, detail: [draftBills.length && `${draftBills.length} draft bill(s)`, staleAtl.length && `ATL check stale for ${staleAtl.map((s) => s.name).slice(0, 3).join(", ")}`].filter(Boolean).join(" · ") || "Up to date", href: "/ap/bills" },
    { label: "Withholding calculated on every payment and deposited", ok: undeposited.length === 0, detail: undeposited.length ? `Rs ${sum(undeposited.map((u) => u.amount)).toFixed(2)} withheld but not yet deposited` : "Nothing outstanding", href: "/tax/withholding" },
    { label: "Bank reconciliation complete, tax challans matched", ok: bankRec.ok && undeposited.length === 0, detail: [...bankRec.problems.slice(0, 3), undeposited.length && "withholding challans outstanding"].filter(Boolean).join(" · ") || "All bank accounts reconciled to period end", href: "/cm/position" },
    { label: "Sales register, tax ledger and annexures reconcile", ok: recDiff.length === 0 && draftInvoices.length === 0, detail: recDiff.length ? `${recDiff.length} unexplained difference(s)` : draftInvoices.length ? `${draftInvoices.length} draft invoice(s) not yet posted` : "Zero differences (FBR and SRB)", href: "/tax/returns" },
    { label: "Depreciation and asset additions posted", ok: (activeAssets.n === 0 || !!deprRun) && faPending.length === 0,
      detail: [activeAssets.n > 0 && !deprRun && `Depreciation not yet run for ${p.name}`, faPending.length && `${faPending.length} Payables asset line(s) not in the register`].filter(Boolean).join(" · ") || "Depreciation run and register complete", href: "/fa/depreciation" },
    { label: "Tax period reviewed, approved and locked after filing", ok: ["filed", "locked"].includes(tpStatus("FBR")), detail: `FBR: ${tpStatus("FBR").replace("_", " ")} · SRB: ${tpStatus("SRB").replace("_", " ")}`, href: "/tax/returns" },
  ];
  return {
    period: p, ar: ar.toFixed(2), ap: ap.neg().toFixed(2), cash: cash.toFixed(2), taxPayable: outputTax.neg().toFixed(2),
    approvals: pendingJournals.length + pendingPayments.length, pendingJournals: pendingJournals.length, pendingPayments: pendingPayments.length,
    checklist, faPending: faPending.length, unreconciledBanks: bankRec.problems.length, einvoicePending: einvPending.length,
    draftBills: draftBills.length, draftInvoices: draftInvoices.length, undepositedWht: undeposited.length,
  };
}
