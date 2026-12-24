/**
 * Reports built only from posted data (PDF §9: "returns are generated from posted data, never typed in").
 */
import { and, asc, eq, gt, gte, lt, lte, ne, or, sql, inArray } from "drizzle-orm";
import { accounts, arAdvanceUses, apBills, apPaymentAllocations, apPayments, arInvoices, arReceiptAllocations, arReceipts, arWriteOffs, documentTaxLines, journalLines, journals, parties, periods, whtCategories, withholdingEntries } from "@/db/schema";
import type { Ctx } from "./core/context";
import { D, sum } from "./money";
import { postedFilter } from "./gl/journals";

/** `beforeClosing` leaves out year-end closing entries, which would otherwise zero the year's profit. */
type Seg = { locationId?: number | null; departmentId?: number | null; projectId?: number | null; beforeClosing?: boolean; /** Go-live balances (opening journals) count as brought forward, not as movements of the period: every line, or only balance sheet accounts. */ broughtForward?: "all" | "balance_sheet" };
const segFilter = (s: Seg) => [
  s.locationId ? eq(journalLines.locationId, s.locationId) : undefined,
  s.departmentId ? eq(journalLines.departmentId, s.departmentId) : undefined,
  s.projectId ? eq(journalLines.projectId, s.projectId) : undefined,
  s.beforeClosing ? ne(journals.source, "close") : undefined,
].filter(Boolean);

const PL_CLASSES = ["revenue", "cost_of_sales", "operating_expense", "other", "income_tax"] as const;

/** Trial balance: opening (before `from`), period movement, closing — per natural account. */
export async function trialBalance(ctx: Ctx, from: string, to: string, seg: Seg = {}) {
  const isOpening = seg.broughtForward === "all" ? sql`or ${journals.source} = 'opening'` : seg.broughtForward === "balance_sheet" ? sql`or (${journals.source} = 'opening' and ${accounts.class} in ('asset', 'liability', 'equity', 'system'))` : sql``;
  const before = sql`(${journals.journalDate} < ${from} ${isOpening})`;
  const rows = await ctx.db
    .select({
      id: accounts.id, code: accounts.code, name: accounts.name, class: accounts.class, category: accounts.category, normal: accounts.normalBalance,
      openDr: sql<string>`coalesce(sum(case when ${before} then ${journalLines.debit} end), 0)`,
      openCr: sql<string>`coalesce(sum(case when ${before} then ${journalLines.credit} end), 0)`,
      dr: sql<string>`coalesce(sum(case when not ${before} then ${journalLines.debit} end), 0)`,
      cr: sql<string>`coalesce(sum(case when not ${before} then ${journalLines.credit} end), 0)`,
    })
    .from(journalLines)
    .innerJoin(journals, eq(journals.id, journalLines.journalId))
    .innerJoin(accounts, eq(accounts.id, journalLines.accountId))
    .where(and(eq(journals.companyId, ctx.companyId), postedFilter(), lte(journals.journalDate, to), ...segFilter(seg)))
    .groupBy(accounts.id).orderBy(asc(accounts.code));
  const lines = rows.map((r) => {
    const opening = D(r.openDr).minus(r.openCr);
    const closing = opening.plus(r.dr).minus(r.cr);
    return { ...r, opening: opening.toFixed(2), periodDr: D(r.dr).toFixed(2), periodCr: D(r.cr).toFixed(2), closing: closing.toFixed(2),
      closingDr: closing.gt(0) ? closing.toFixed(2) : "0.00", closingCr: closing.lt(0) ? closing.abs().toFixed(2) : "0.00" };
  }).filter((l) => !D(l.opening).isZero() || !D(l.periodDr).isZero() || !D(l.periodCr).isZero());
  const totals = {
    periodDr: sum(lines.map((l) => l.periodDr)).toFixed(2), periodCr: sum(lines.map((l) => l.periodCr)).toFixed(2),
    closingDr: sum(lines.map((l) => l.closingDr)).toFixed(2), closingCr: sum(lines.map((l) => l.closingCr)).toFixed(2),
  };
  return { lines, totals, balanced: totals.closingDr === totals.closingCr && totals.periodDr === totals.periodCr };
}

/** Income statement for a date range (natural sign: income positive, expense positive). */
export async function incomeStatement(ctx: Ctx, from: string, to: string, seg: Seg = {}) {
  const tb = await trialBalance(ctx, from, to, { ...seg, beforeClosing: true });
  const pl = tb.lines.filter((l) => (PL_CLASSES as readonly string[]).includes(l.class));
  const amt = (l: (typeof pl)[number]) => D(l.periodCr).minus(l.periodDr); // credit-positive
  const section = (cls: string, sign: 1 | -1) => {
    const ls = pl.filter((l) => l.class === cls).map((l) => ({ code: l.code, name: l.name, amount: amt(l).times(sign).toFixed(2) }));
    return { lines: ls, total: sum(ls.map((l) => l.amount)).toFixed(2) };
  };
  const revenue = section("revenue", 1);
  const cos = section("cost_of_sales", -1);
  const opex = section("operating_expense", -1);
  const other = section("other", 1);
  const tax = section("income_tax", -1);
  const gross = D(revenue.total).minus(cos.total);
  const operating = gross.minus(opex.total);
  const pbt = operating.plus(other.total);
  const pat = pbt.minus(tax.total);
  return { revenue, cos, opex, other, tax, grossProfit: gross.toFixed(2), operatingProfit: operating.toFixed(2), profitBeforeTax: pbt.toFixed(2), profitAfterTax: pat.toFixed(2) };
}

/** Balance sheet at a date. Unclosed P&L is shown as "current year profit" within equity. */
export async function balanceSheet(ctx: Ctx, asOf: string, fyStart: string) {
  const tb = await trialBalance(ctx, "1900-01-01", asOf);
  const bal = (cls: string, sign: 1 | -1) => {
    const ls = tb.lines.filter((l) => l.class === cls).map((l) => ({ code: l.code, name: l.name, category: l.category, amount: D(l.closing).times(sign).toFixed(2) }));
    return { lines: ls, total: sum(ls.map((l) => l.amount)).toFixed(2) };
  };
  const assets = bal("asset", 1);
  const liabilities = bal("liability", -1);
  const equity = bal("equity", -1);
  const system = bal("system", -1);
  const pl = tb.lines.filter((l) => (PL_CLASSES as readonly string[]).includes(l.class));
  const currentProfit = sum(pl.map((l) => D(l.closing).neg()));
  const eqTotal = D(equity.total).plus(system.total).plus(currentProfit);
  return {
    asOf, fyStart, assets, liabilities, equity, system, currentYearProfit: currentProfit.toFixed(2),
    totalEquity: eqTotal.toFixed(2), totalLiabilitiesAndEquity: eqTotal.plus(liabilities.total).toFixed(2),
    balanced: D(assets.total).eq(eqTotal.plus(liabilities.total)),
  };
}

/** Account ledger with running balance and source document references (audit drill-down). */
export async function accountLedger(ctx: Ctx, accountId: number, from: string, to: string) {
  const [opening] = await ctx.db.select({ bal: sql<string>`coalesce(sum(${journalLines.debit} - ${journalLines.credit}), 0)` })
    .from(journalLines).innerJoin(journals, eq(journals.id, journalLines.journalId))
    .where(and(eq(journals.companyId, ctx.companyId), postedFilter(), eq(journalLines.accountId, accountId), lt(journals.journalDate, from)));
  const rows = await ctx.db.select({ line: journalLines, journal: journals, party: parties.legalName })
    .from(journalLines).innerJoin(journals, eq(journals.id, journalLines.journalId))
    .leftJoin(parties, eq(parties.id, journalLines.partyId))
    .where(and(eq(journals.companyId, ctx.companyId), postedFilter(), eq(journalLines.accountId, accountId), gte(journals.journalDate, from), lte(journals.journalDate, to)))
    .orderBy(asc(journals.journalDate), asc(journals.id), asc(journalLines.lineNo));
  let run = D(opening.bal);
  const lines = rows.map((r) => { run = run.plus(r.line.debit).minus(r.line.credit); return { ...r, balance: run.toFixed(2) }; });
  return { opening: D(opening.bal).toFixed(2), lines, closing: run.toFixed(2) };
}

/**
 * What was still open on each customer invoice or supplier bill at a date: the document less receipts or
 * payments, credit or debit notes and write-offs dated on or before it.
 */
export async function openItems(ctx: Ctx, side: "ar" | "ap", asOf: string) {
  const applied = new Map<number, ReturnType<typeof D>>();
  const add = (rows: { id: number | null; amt: string }[]) => { for (const r of rows) if (r.id) applied.set(r.id, (applied.get(r.id) ?? D(0)).plus(r.amt)); };
  if (side === "ar") {
    add(await ctx.db.select({ id: arReceiptAllocations.invoiceId, amt: arReceiptAllocations.amount }).from(arReceiptAllocations).innerJoin(arReceipts, eq(arReceipts.id, arReceiptAllocations.receiptId))
      .where(and(eq(arReceipts.companyId, ctx.companyId), or(eq(arReceipts.status, "posted"), gt(arReceipts.reversedOn, asOf)), lte(arReceipts.receiptDate, asOf))));
    add(await ctx.db.select({ id: arAdvanceUses.invoiceId, amt: arAdvanceUses.amount }).from(arAdvanceUses).where(and(eq(arAdvanceUses.companyId, ctx.companyId), eq(arAdvanceUses.kind, "apply"), lte(arAdvanceUses.useDate, asOf))));
    add(await ctx.db.select({ id: arInvoices.originalInvoiceId, amt: arInvoices.total }).from(arInvoices).where(and(eq(arInvoices.companyId, ctx.companyId), eq(arInvoices.docType, "credit_note"), eq(arInvoices.status, "posted"), lte(arInvoices.invoiceDate, asOf))));
    add(await ctx.db.select({ id: arWriteOffs.invoiceId, amt: arWriteOffs.amount }).from(arWriteOffs).where(and(eq(arWriteOffs.companyId, ctx.companyId), lte(arWriteOffs.writeOffDate, asOf))));
    return (await ctx.db.select({ d: arInvoices, p: parties }).from(arInvoices).innerJoin(parties, eq(parties.id, arInvoices.customerId))
      .where(and(eq(arInvoices.companyId, ctx.companyId), eq(arInvoices.status, "posted"), inArray(arInvoices.docType, ["invoice", "debit_note"]), lte(arInvoices.invoiceDate, asOf))))
      .map(({ d, p }) => ({ id: d.id, number: d.number, party: p.legalName, partyId: p.id, date: d.invoiceDate, due: d.dueDate, open: D(d.total).minus(applied.get(d.id) ?? 0) }));
  }
  add(await ctx.db.select({ id: apPaymentAllocations.billId, amt: apPaymentAllocations.amount }).from(apPaymentAllocations).innerJoin(apPayments, eq(apPayments.id, apPaymentAllocations.paymentId))
    .where(and(eq(apPayments.companyId, ctx.companyId), or(eq(apPayments.status, "posted"), gt(apPayments.reversedOn, asOf)), lte(apPayments.paymentDate, asOf))));
  add(await ctx.db.select({ id: apBills.originalBillId, amt: apBills.total }).from(apBills).where(and(eq(apBills.companyId, ctx.companyId), eq(apBills.docType, "debit_note"), eq(apBills.status, "posted"), lte(apBills.billDate, asOf))));
  return (await ctx.db.select({ d: apBills, p: parties }).from(apBills).innerJoin(parties, eq(parties.id, apBills.vendorId))
    .where(and(eq(apBills.companyId, ctx.companyId), eq(apBills.status, "posted"), eq(apBills.docType, "bill"), lte(apBills.billDate, asOf))))
    .map(({ d, p }) => ({ id: d.id, number: d.number, party: p.legalName, partyId: p.id, date: d.billDate, due: d.dueDate, open: D(d.total).minus(applied.get(d.id) ?? 0) }));
}

/** Open-item aging for AR (customers) or AP (vendors). */
export async function aging(ctx: Ctx, side: "ar" | "ap", asOf: string) {
  const docs = await openItems(ctx, side, asOf);
  const buckets = ["current", "1-30", "31-60", "61-90", "90+"] as const;
  const byParty = new Map<number, { partyId: number; party: string; buckets: Record<string, ReturnType<typeof D>>; total: ReturnType<typeof D> }>();
  const items = docs.filter((d) => d.open.gt(0)).map((d) => {
    const days = Math.floor((Date.parse(asOf) - Date.parse(d.due)) / 86400000);
    const b = days <= 0 ? "current" : days <= 30 ? "1-30" : days <= 60 ? "31-60" : days <= 90 ? "61-90" : "90+";
    const row = byParty.get(d.partyId) ?? { partyId: d.partyId, party: d.party, buckets: Object.fromEntries(buckets.map((k) => [k, D(0)])), total: D(0) };
    row.buckets[b] = row.buckets[b].plus(d.open); row.total = row.total.plus(d.open); byParty.set(d.partyId, row);
    return { ...d, open: d.open.toFixed(2), daysOverdue: Math.max(days, 0), bucket: b };
  });
  const parties_ = [...byParty.values()].map((r) => ({ partyId: r.partyId, party: r.party, total: r.total.toFixed(2), buckets: Object.fromEntries(buckets.map((k) => [k, r.buckets[k].toFixed(2)])) }));
  const totals = Object.fromEntries(buckets.map((k) => [k, sum(parties_.map((p) => p.buckets[k])).toFixed(2)]));
  return { buckets, items, parties: parties_, totals, total: sum(items.map((i) => i.open)).toFixed(2) };
}

/**
 * Sales tax register — the data behind Annexure-C (sales) for FBR or the provincial return.
 * One row per document line with its frozen tax lines.
 */
export async function salesTaxRegister(ctx: Ctx, periodId: number, jurisdiction?: string) {
  const [p] = await ctx.db.select().from(periods).where(and(eq(periods.id, periodId), eq(periods.companyId, ctx.companyId)));
  const docs = await ctx.db.select({ inv: arInvoices, cust: parties }).from(arInvoices).innerJoin(parties, eq(parties.id, arInvoices.customerId))
    .where(and(eq(arInvoices.companyId, ctx.companyId), inArray(arInvoices.status, ["posted", "cancelled"]), gte(arInvoices.invoiceDate, p.startDate), lte(arInvoices.invoiceDate, p.endDate)))
    .orderBy(asc(arInvoices.invoiceDate), asc(arInvoices.number));
  const ids = docs.filter((d) => d.inv.status === "posted").map((d) => d.inv.id);
  const taxes = ids.length ? await ctx.db.select().from(documentTaxLines).where(and(eq(documentTaxLines.companyId, ctx.companyId), eq(documentTaxLines.docType, "ar_invoice"), inArray(documentTaxLines.docId, ids))) : [];
  const rows = docs.filter((d) => d.inv.status === "posted").flatMap(({ inv, cust }) => {
    const sign = inv.docType === "credit_note" ? -1 : 1;
    const snap = (inv.buyerSnapshot ?? {}) as Record<string, string | null>;
    return taxes.filter((t) => t.docId === inv.id && (!jurisdiction || t.jurisdiction === jurisdiction)).map((t) => ({
      docNo: inv.number, docType: inv.docType, date: inv.invoiceDate, buyer: cust.legalName, buyerNtn: snap.ntn ?? snap.cnic ?? "", buyerStrn: snap.strn ?? "",
      buyerType: snap.isSalesTaxRegistered ? "Registered" : "Unregistered", fbrInvoiceNo: inv.fbrInvoiceNo, einvoiceStatus: inv.einvoiceStatus,
      taxCode: `${t.taxCode} v${t.ruleVersion}`, jurisdiction: t.jurisdiction, taxType: t.taxType, category: t.taxCategory, rate: t.rate,
      value: D(t.baseAmount).times(sign).toFixed(2), tax: D(t.amount).times(sign).toFixed(2),
    }));
  });
  return { period: p, rows, totalValue: sum(rows.filter((r) => r.taxType !== "further_tax").map((r) => r.value)).toFixed(2), totalTax: sum(rows.map((r) => r.tax)).toFixed(2) };
}

/** Purchase register — the data behind the purchases annexure, with creditability per line. */
export async function purchaseTaxRegister(ctx: Ctx, periodId: number, jurisdiction?: string) {
  const [p] = await ctx.db.select().from(periods).where(and(eq(periods.id, periodId), eq(periods.companyId, ctx.companyId)));
  const docs = await ctx.db.select({ bill: apBills, v: parties }).from(apBills).innerJoin(parties, eq(parties.id, apBills.vendorId))
    .where(and(eq(apBills.companyId, ctx.companyId), eq(apBills.status, "posted"), gte(apBills.billDate, p.startDate), lte(apBills.billDate, p.endDate)))
    .orderBy(asc(apBills.billDate));
  const ids = docs.map((d) => d.bill.id);
  const taxes = ids.length ? await ctx.db.select().from(documentTaxLines).where(and(eq(documentTaxLines.companyId, ctx.companyId), eq(documentTaxLines.docType, "ap_bill"), inArray(documentTaxLines.docId, ids))) : [];
  const rows = docs.flatMap(({ bill, v }) => {
    const sign = bill.docType === "debit_note" ? -1 : 1;
    return taxes.filter((t) => t.docId === bill.id && (!jurisdiction || t.jurisdiction === jurisdiction)).map((t) => ({
      docNo: bill.number, date: bill.billDate, supplier: v.legalName, supplierNtn: v.ntn ?? v.cnic ?? "", supplierStrn: v.strn ?? "",
      supplierInvoiceNo: bill.supplierInvoiceNo, supplierFbrInvoiceNo: bill.supplierFbrInvoiceNo, taxCode: `${t.taxCode} v${t.ruleVersion}`,
      jurisdiction: t.jurisdiction, rate: t.rate, value: D(t.baseAmount).times(sign).toFixed(2), tax: D(t.amount).times(sign).toFixed(2),
      creditable: t.creditable, reverseCharge: t.isReverseCharge,
    }));
  });
  return { period: p, rows, totalTax: sum(rows.map((r) => r.tax)).toFixed(2), creditableTax: sum(rows.filter((r) => r.creditable).map((r) => r.tax)).toFixed(2) };
}

/** Withholding statement for a period: deducted by us (to deposit) and deducted from us (to claim). */
export async function withholdingStatement(ctx: Ctx, periodId: number) {
  const rows = await ctx.db.select({ e: withholdingEntries, p: parties, c: whtCategories }).from(withholdingEntries)
    .innerJoin(parties, eq(parties.id, withholdingEntries.partyId)).leftJoin(whtCategories, eq(whtCategories.id, withholdingEntries.categoryId))
    .where(and(eq(withholdingEntries.companyId, ctx.companyId), eq(withholdingEntries.periodId, periodId)))
    .orderBy(asc(withholdingEntries.entryDate));
  const map = rows.map(({ e, p, c }) => ({ ...e, party: p.legalName, partyNtn: p.ntn ?? p.cnic, category: c?.name ?? (e.taxType === "st_withholding" ? "Sales tax withheld by customer" : "Income tax withheld by customer") }));
  const byUs = map.filter((r) => r.direction === "deducted_by_us");
  const fromUs = map.filter((r) => r.direction === "deducted_from_us");
  return { byUs, fromUs, totalByUs: sum(byUs.map((r) => r.amount)).toFixed(2), undeposited: sum(byUs.filter((r) => !r.challanNo).map((r) => r.amount)).toFixed(2), totalFromUs: sum(fromUs.map((r) => r.amount)).toFixed(2) };
}

/**
 * Pre-filing reconciliation (PDF §14.2): sales register = output-tax ledger; purchase register (creditable) = input-tax ledger.
 * Any difference must be explained before the return is filed.
 */
export async function taxReconciliation(ctx: Ctx, periodId: number, jurisdiction: string) {
  const [p] = await ctx.db.select().from(periods).where(eq(periods.id, periodId));
  const sales = await salesTaxRegister(ctx, periodId, jurisdiction);
  const purchases = await purchaseTaxRegister(ctx, periodId, jurisdiction);
  const ledger = await ctx.db
    .select({ tag: accounts.taxTag, dr: sql<string>`coalesce(sum(${journalLines.debit}),0)`, cr: sql<string>`coalesce(sum(${journalLines.credit}),0)` })
    .from(journalLines).innerJoin(journals, eq(journals.id, journalLines.journalId)).innerJoin(accounts, eq(accounts.id, journalLines.accountId))
    .where(and(eq(journals.companyId, ctx.companyId), postedFilter(), gte(journals.journalDate, p.startDate), lte(journals.journalDate, p.endDate),
      eq(journalLines.jurisdiction, jurisdiction as never), inArray(journals.source, ["ar", "ap", "reversal"])))
    .groupBy(accounts.taxTag);
  const tagAmt = (tags: string[], side: "cr" | "dr") => sum(ledger.filter((l) => tags.includes(l.tag ?? "")).map((l) => (side === "cr" ? D(l.cr).minus(l.dr) : D(l.dr).minus(l.cr))));
  const outputLedger = tagAmt(["st_output", "further_tax", "pst_output"], "cr");
  const inputLedger = tagAmt(["st_input", "pst_input"], "dr");
  const purchaseCreditable = sum(purchases.rows.filter((r) => r.creditable).map((r) => r.tax));
  const pendingEinvoices = sales.rows.filter((r) => r.jurisdiction === "FBR" && r.einvoiceStatus !== "accepted" && r.einvoiceStatus !== "not_required").map((r) => r.docNo);
  return {
    period: p, jurisdiction,
    checks: [
      { name: "Sales register tax = output tax ledger", register: sales.totalTax, ledger: outputLedger.toFixed(2), difference: D(sales.totalTax).minus(outputLedger).toFixed(2) },
      { name: "Purchase register (creditable) = input tax ledger", register: purchaseCreditable.toFixed(2), ledger: inputLedger.toFixed(2), difference: purchaseCreditable.minus(inputLedger).toFixed(2) },
    ],
    pendingEinvoices: [...new Set(pendingEinvoices)],
  };
}
