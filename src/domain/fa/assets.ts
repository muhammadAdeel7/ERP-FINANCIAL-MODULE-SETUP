/**
 * Fixed Assets (roadmap phase 4): asset register, additions (manual or from posted Payables lines),
 * monthly depreciation with catch-up, retirements with gain/loss, and a book + tax register.
 *
 * Accounting
 *  - Addition (manual):    Dr asset account (category)            Cr offset account chosen by the user
 *  - Addition (Payables):  no journal: the bill already debited the asset account (cost incl. capitalised tax)
 *  - Depreciation:         Dr depreciation expense (by department) Cr accumulated depreciation (category)
 *  - Retirement:           Dr accumulated depreciation, Dr bank (proceeds), Cr asset cost; Cr 7030 gain / Dr 7130 loss
 * Conventions: depreciation starts in the month the asset is placed in service (full-month convention)
 * and is charged for every month not yet charged up to the run's period.
 */
import { and, asc, desc, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import {
  accounts, apBillLines, apBills, assetCategories, bankAccounts, departments, documentTaxLines, faDepreciation,
  faDepreciationRuns, faEvents, faUsage, fixedAssets, locations, parties, periods,
} from "@/db/schema";
import type { Tx } from "@/db/client";
import type { Ctx } from "../core/context";
import { DomainError, assert, translateDbError } from "../core/errors";
import { audit } from "../core/audit";
import { nextNumber } from "../core/sequences";
import { requirePermission } from "../core/permissions";
import { D, round2, sum } from "../money";
import { postSystemJournal } from "../gl/journals";
import { fiscalYearForDate } from "../gl/periods";
import { createBill, postBill, previewBill, type BillInput } from "../ap/bills";

type Asset = typeof fixedAssets.$inferSelect;
type Category = typeof assetCategories.$inferSelect;
const LIFE_BASED: Asset["method"][] = ["straight_line", "double_declining", "sum_of_years"];
const GAIN_ON_DISPOSAL = "7030";
const LOSS_ON_DISPOSAL = "7130";

const monthIdx = (d: string) => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7)) - 1;
const monthEnd = (idx: number) => {
  const y = Math.floor(idx / 12), m = idx % 12;
  return new Date(Date.UTC(y, m + 1, 0)).toISOString().slice(0, 10);
};
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// ───────────────────────────── Categories (setup) ─────────────────────────────
export async function listCategories(ctx: Ctx) {
  return ctx.db.select().from(assetCategories).where(eq(assetCategories.companyId, ctx.companyId)).orderBy(asc(assetCategories.code));
}

export interface CategoryInput {
  id?: number; code: string; name: string; assetAccountId: number; accumAccountId?: number | null; expenseAccountId?: number | null;
  method: Asset["method"]; lifeMonths?: number | null; rbRate?: string | null; taxRate?: string | null; isActive?: boolean;
}

export async function saveCategory(ctx: Ctx, input: CategoryInput) {
  requirePermission(ctx, "setup.manage");
  assert(input.code.trim() && input.name.trim(), "Code and name are required.");
  if (input.method !== "none") {
    assert(input.accumAccountId && input.expenseAccountId, "Depreciating categories need accumulated depreciation and expense accounts.");
    if (LIFE_BASED.includes(input.method)) assert((input.lifeMonths ?? 0) > 0, "This method needs a useful life in months.");
    if (input.method === "reducing_balance") assert(D(input.rbRate ?? 0).gt(0), "Reducing-balance categories need an annual rate.");
  }
  const values = {
    companyId: ctx.companyId, code: input.code.trim().toUpperCase(), name: input.name.trim(), assetAccountId: input.assetAccountId,
    accumAccountId: input.method === "none" ? null : input.accumAccountId ?? null, expenseAccountId: input.method === "none" ? null : input.expenseAccountId ?? null,
    method: input.method, lifeMonths: input.lifeMonths ?? null, rbRate: input.rbRate || null, taxRate: input.taxRate || null, isActive: input.isActive ?? true,
  };
  try {
    return await ctx.db.transaction(async (tx) => {
      if (input.id) {
        const [old] = await tx.select().from(assetCategories).where(and(eq(assetCategories.id, input.id), eq(assetCategories.companyId, ctx.companyId)));
        assert(old, "Category not found.");
        await tx.update(assetCategories).set(values).where(eq(assetCategories.id, input.id));
        await audit(tx, ctx, { entity: "asset_category", entityId: input.id, action: "update", oldValues: old, newValues: values });
        return input.id;
      }
      const [c] = await tx.insert(assetCategories).values(values).returning();
      await audit(tx, ctx, { entity: "asset_category", entityId: c.id, action: "create", newValues: values });
      return c.id;
    });
  } catch (e) { translateDbError(e); }
}

async function loadCategory(tx: Tx, ctx: Ctx, id: number) {
  const [c] = await tx.select().from(assetCategories).where(and(eq(assetCategories.id, id), eq(assetCategories.companyId, ctx.companyId)));
  if (!c) throw new DomainError("Asset category not found.", "not_found");
  return c;
}

// ───────────────────────────── Additions ─────────────────────────────
export interface AssetInput {
  description: string; categoryId: number; inServiceDate: string; cost: string; residualValue?: string;
  tagNo?: string | null; serialNo?: string | null; locationId?: number | null; departmentId?: number | null; custodian?: string | null; unitsTotal?: string | null;
  vendorId?: number | null; lifeMonths?: number | null; rbRate?: string | null;
}

function assetTerms(cat: Category, input: Pick<AssetInput, "lifeMonths" | "rbRate" | "unitsTotal">) {
  const method = cat.method;
  const lifeMonths = LIFE_BASED.includes(method) ? (input.lifeMonths || cat.lifeMonths) : null;
  const rbRate = method === "reducing_balance" ? (input.rbRate || cat.rbRate) : null;
  const unitsTotal = method === "units" ? input.unitsTotal || null : null;
  if (LIFE_BASED.includes(method)) assert(lifeMonths && lifeMonths > 0, "Enter a useful life in months.");
  if (method === "units") assert(unitsTotal && D(unitsTotal).gt(0), "Enter the total output expected over the asset's life.");
  if (method === "reducing_balance") assert(rbRate && D(rbRate).gt(0), "Enter an annual depreciation rate.");
  return { method, lifeMonths, rbRate, unitsTotal };
}

async function insertAsset(tx: Tx, ctx: Ctx, input: AssetInput, cat: Category, extra: Partial<typeof fixedAssets.$inferInsert>) {
  assert(input.description?.trim(), "Enter a description.");
  const cost = round2(input.cost);
  const residual = round2(input.residualValue || 0);
  assert(cost.gt(0), "Cost must be more than zero.");
  assert(residual.gte(0) && residual.lt(cost), "Residual value must be at least zero and less than cost.");
  const fy = await fiscalYearForDate(tx, ctx.companyId, input.inServiceDate);
  const number = await nextNumber(tx, ctx.companyId, "fa_asset", fy.taxYear);
  const [a] = await tx.insert(fixedAssets).values({
    companyId: ctx.companyId, number, description: input.description.trim(), categoryId: cat.id,
    tagNo: input.tagNo || null, serialNo: input.serialNo || null, locationId: input.locationId || null, departmentId: input.departmentId || null,
    custodian: input.custodian || null, vendorId: input.vendorId || null, inServiceDate: input.inServiceDate,
    cost: cost.toFixed(2), residualValue: residual.toFixed(2), ...assetTerms(cat, input),
    createdBy: ctx.userId, ...extra,
  }).returning();
  return a;
}

/**
 * Add an asset straight from the supplier's invoice, typed in on the asset form. In one step this books
 * the invoice in Payables (so the supplier can be paid and input tax claimed), posts it, and adds the
 * asset from that bill line. Tax is worked out by the tax engine unless a manual amount is given.
 */
export interface AssetInvoiceInput {
  vendorId: number; invoiceNo: string; invoiceDate: string; fbrInvoiceNo?: string | null;
  amount: string; manualTax?: string | null; manualTaxReason?: string | null;
}
export async function addAssetWithInvoice(ctx: Ctx, input: Omit<AssetInput, "cost" | "vendorId"> & AssetInvoiceInput) {
  requirePermission(ctx, "fa.manage");
  requirePermission(ctx, "ap.post");
  assert(input.vendorId, "Choose the supplier.");
  assert(input.invoiceNo?.trim(), "Enter the supplier's invoice number.");
  assert(input.invoiceDate, "Enter the invoice date.");
  let amount; try { amount = D(input.amount); } catch { amount = D(0); }
  assert(amount.gt(0), "Enter the invoice amount before tax.");
  try {
    return await ctx.db.transaction(async (tx) => {
      const inner: Ctx = { ...ctx, db: tx as never };
      const cat = await loadCategory(tx, ctx, input.categoryId);
      const bill: BillInput = {
        vendorId: input.vendorId, billDate: input.invoiceDate, supplierInvoiceNo: input.invoiceNo.trim(), supplierFbrInvoiceNo: input.fbrInvoiceNo || null,
        locationId: input.locationId ?? null, departmentId: input.departmentId ?? null, notes: `Fixed asset: ${input.description}`,
        lines: [{ description: input.description, kind: "goods", quantity: 1, unitPrice: amount.toFixed(2), accountId: cat.assetAccountId }],
      };
      if (input.manualTax != null && input.manualTax !== "") {
        const p = await previewBill(inner, bill);
        const first = p.taxes.find((t) => !t.reverseCharge);
        assert(first, "No sales tax applies to this supplier and item, so there is no tax amount to change. Leave tax on automatic.");
        bill.taxOverrides = { [`1:${first.code}`]: input.manualTax };
        bill.taxOverrideReason = input.manualTaxReason ?? null;
      }
      const billId = (await createBill(inner, bill))!;
      await postBill(inner, billId);
      const [line] = await tx.select().from(apBillLines).where(eq(apBillLines.billId, billId));
      const assetId = (await addFromPayables(inner, line.id, input))!;
      await tx.update(fixedAssets).set({ invoiceNo: input.invoiceNo.trim(), invoiceDate: input.invoiceDate }).where(eq(fixedAssets.id, assetId));
      return assetId;
    });
  } catch (e) { translateDbError(e); }
}

/** Manual addition: capitalises the cost against an offset account (e.g. CWIP 1570, other payables, bank). */
export async function addAsset(ctx: Ctx, input: AssetInput & { offsetAccountId: number; invoiceNo?: string | null; invoiceDate?: string | null; projectId?: number | null }) {
  requirePermission(ctx, "fa.manage");
  try {
    return await ctx.db.transaction(async (tx) => {
      const cat = await loadCategory(tx, ctx, input.categoryId);
      assert(input.offsetAccountId !== cat.assetAccountId, "The offset account cannot be the asset account itself.");
      const a = await insertAsset(tx, ctx, input, cat, { invoiceNo: input.invoiceNo || null, invoiceDate: input.invoiceDate || null });
      const j = await postSystemJournal(tx, ctx, {
        source: "fa", journalDate: input.inServiceDate, description: `Asset addition ${a.number} ${a.description}`,
        sourceDocType: "fa_asset", sourceDocId: a.id, sourceDocNo: a.number, projectId: input.projectId,
        lines: [
          { accountId: cat.assetAccountId, debit: a.cost, locationId: a.locationId, departmentId: a.departmentId, description: a.description },
          { accountId: input.offsetAccountId, credit: a.cost, locationId: a.locationId, departmentId: a.departmentId, description: a.description },
        ],
      });
      await tx.update(fixedAssets).set({ additionJournalId: j.id }).where(eq(fixedAssets.id, a.id));
      await audit(tx, ctx, { entity: "fixed_asset", entityId: a.id, action: "create", newValues: { ...input, number: a.number } });
      return a.id;
    });
  } catch (e) { translateDbError(e); }
}

/** Posted Payables lines charged to an asset-category account that are not yet in the register ("mass additions"). */
export async function pendingAdditions(ctx: Ctx) {
  const cats = await listCategories(ctx);
  const assetAccIds = [...new Set(cats.map((c) => c.assetAccountId))];
  if (!assetAccIds.length) return [];
  const rows = await ctx.db.select({
    lineId: apBillLines.id, billId: apBills.id, billNo: apBills.number, billDate: apBills.billDate, vendorId: apBills.vendorId, vendor: parties.legalName,
    description: apBillLines.description, amount: apBillLines.amount, accountId: apBillLines.accountId, accountCode: accounts.code, accountName: accounts.name,
    capitalisedTax: sql<string>`coalesce((select sum(${documentTaxLines.amount}) from ${documentTaxLines} where ${documentTaxLines.docType} = 'ap_bill'
      and ${documentTaxLines.docLineId} = ${apBillLines.id} and ${documentTaxLines.accountId} = ${apBillLines.accountId}), 0)`,
  }).from(apBillLines).innerJoin(apBills, eq(apBills.id, apBillLines.billId)).innerJoin(parties, eq(parties.id, apBills.vendorId))
    .innerJoin(accounts, eq(accounts.id, apBillLines.accountId))
    .leftJoin(fixedAssets, eq(fixedAssets.apBillLineId, apBillLines.id))
    .where(and(eq(apBills.companyId, ctx.companyId), eq(apBills.status, "posted"), eq(apBills.docType, "bill"),
      inArray(apBillLines.accountId, assetAccIds), isNull(fixedAssets.id)))
    .orderBy(asc(apBills.billDate), asc(apBillLines.id));
  return rows.map((r) => ({
    ...r, cost: D(r.amount).plus(r.capitalisedTax).toFixed(2),
    categories: cats.filter((c) => c.assetAccountId === r.accountId && c.isActive).map((c) => ({ id: c.id, code: c.code, name: c.name })),
  }));
}

/** Add a posted Payables line to the register. Cost = line amount + any tax capitalised on it. No journal: the bill already posted it. */
export async function addFromPayables(ctx: Ctx, lineId: number, input: Omit<AssetInput, "cost" | "vendorId">) {
  requirePermission(ctx, "fa.manage");
  try {
    return await ctx.db.transaction(async (tx) => {
      const pending = (await pendingAdditions({ ...ctx, db: tx as never })).find((p) => p.lineId === lineId);
      assert(pending, "That Payables line is not available for addition (already added, not posted, or not an asset account).");
      const cat = await loadCategory(tx, ctx, input.categoryId);
      assert(cat.assetAccountId === pending.accountId, "The category's asset account must match the account the bill was charged to.");
      const a = await insertAsset(tx, ctx, { ...input, cost: pending.cost, vendorId: pending.vendorId }, cat,
        { apBillId: pending.billId, apBillLineId: pending.lineId });
      await audit(tx, ctx, { entity: "fixed_asset", entityId: a.id, action: "create_from_ap", newValues: { bill: pending.billNo, line: lineId, cost: pending.cost } });
      return a.id;
    });
  } catch (e) { translateDbError(e); }
}

// ───────────────────────────── Depreciation ─────────────────────────────
type Terms = Pick<Asset, "method" | "cost" | "residualValue" | "accumulatedDepr" | "lifeMonths" | "rbRate"> & Partial<Pick<Asset, "rebaseNbv" | "rebaseMonths" | "unitsTotal">>;
/**
 * Depreciation for one asset for a number of months, never below residual value. `elapsed` is the months already
 * charged (sum of the years' digits needs the asset's age); `units` is the output of those months (units of production).
 */
export function depreciationFor(a: Terms, months: number, elapsed = 0, units: string | number = 0) {
  if (a.method === "none" || months <= 0) return D(0);
  const headroom = D(a.cost).minus(a.residualValue).minus(a.accumulatedDepr);
  if (headroom.lte(0)) return D(0);
  let charge = D(0);
  if (a.method === "straight_line") {
    // After a revaluation or impairment, the new book value is spread over the months that were left.
    charge = a.rebaseNbv && a.rebaseMonths ? D(a.rebaseNbv).minus(a.residualValue).div(a.rebaseMonths).times(months) : D(a.cost).minus(a.residualValue).div(a.lifeMonths!).times(months);
  } else if (a.method === "sum_of_years") {
    const years = Math.ceil(a.lifeMonths! / 12), digits = (years * (years + 1)) / 2, base = D(a.cost).minus(a.residualValue);
    for (let i = elapsed; i < elapsed + months; i++) charge = charge.plus(base.times(Math.max(0, years - Math.floor(i / 12))).div(digits).div(12));
    if (elapsed + months >= a.lifeMonths!) charge = headroom;
  } else if (a.method === "units") {
    charge = D(a.cost).minus(a.residualValue).times(units).div(a.unitsTotal!);
  } else {
    // Double declining is twice the straight-line rate on the falling balance.
    const annual = a.method === "double_declining" ? D(2400).div(a.lifeMonths!) : D(a.rbRate!);
    let nbv = D(a.cost).minus(a.accumulatedDepr);
    for (let i = 0; i < months; i++) { const m = nbv.times(annual).div(1200); charge = charge.plus(m); nbv = nbv.minus(m); }
  }
  return round2(charge.gt(headroom) ? headroom : charge);
}

async function loadPeriod(tx: Tx, ctx: Ctx, periodId: number) {
  const [p] = await tx.select().from(periods).where(and(eq(periods.id, periodId), eq(periods.companyId, ctx.companyId)));
  if (!p) throw new DomainError("Period not found.", "not_found");
  return p;
}

async function computeRun(tx: Tx, ctx: Ctx, periodId: number) {
  const p = await loadPeriod(tx, ctx, periodId);
  const upto = monthIdx(p.endDate);
  const rows = await tx.select({ a: fixedAssets, c: assetCategories }).from(fixedAssets)
    .innerJoin(assetCategories, eq(assetCategories.id, fixedAssets.categoryId))
    .where(and(eq(fixedAssets.companyId, ctx.companyId), eq(fixedAssets.status, "active"), lte(fixedAssets.inServiceDate, p.endDate)))
    .orderBy(asc(fixedAssets.number));
  const usage = await tx.select({ id: faUsage.assetId, units: faUsage.units, end: periods.endDate }).from(faUsage).innerJoin(periods, eq(periods.id, faUsage.periodId)).where(eq(periods.companyId, ctx.companyId));
  const lines = rows.map(({ a, c }) => {
    const from = a.deprThrough ? monthIdx(a.deprThrough) + 1 : monthIdx(a.inServiceDate);
    const months = Math.max(0, upto - from + 1);
    const units = sum(usage.filter((u) => u.id === a.id && monthIdx(u.end) >= from && monthIdx(u.end) <= upto).map((u) => u.units));
    const amount = depreciationFor(a, months, from - monthIdx(a.inServiceDate), units.toString());
    return { asset: a, category: c, months, amount: amount.toFixed(2), fromMonth: from <= upto ? `${MONTHS[from % 12]} ${Math.floor(from / 12)}` : null };
  }).filter((l) => l.asset.method !== "none");
  return { period: p, lines, total: sum(lines.map((l) => l.amount)).toFixed(2) };
}

export async function previewDepreciation(ctx: Ctx, periodId: number) {
  return computeRun(ctx.db as unknown as Tx, ctx, periodId);
}

/** Post depreciation for a period (once per period, in order). One journal, grouped by account and segment. */
export async function runDepreciation(ctx: Ctx, periodId: number) {
  requirePermission(ctx, "fa.manage");
  try {
    return await ctx.db.transaction(async (tx) => {
      const run = await computeRun(tx, ctx, periodId);
      assert(run.period.status === "open", `Period ${run.period.name} is closed.`);
      const [latest] = await tx.select({ name: periods.name, endDate: periods.endDate }).from(faDepreciationRuns)
        .innerJoin(periods, eq(periods.id, faDepreciationRuns.periodId))
        .where(eq(faDepreciationRuns.companyId, ctx.companyId)).orderBy(desc(periods.endDate)).limit(1);
      assert(!latest || latest.endDate < run.period.endDate,
        `Depreciation has already been run for ${latest?.name}. Runs must go forward in time.`);
      const charged = run.lines.filter((l) => D(l.amount).gt(0));
      let journalId: number | null = null;
      if (charged.length) {
        const dr = new Map<string, { accountId: number; departmentId: number | null; locationId: number | null; amount: ReturnType<typeof D> }>();
        const cr = new Map<number, ReturnType<typeof D>>();
        for (const l of charged) {
          const k = `${l.category.expenseAccountId}|${l.asset.departmentId ?? ""}|${l.asset.locationId ?? ""}`;
          const cur = dr.get(k) ?? { accountId: l.category.expenseAccountId!, departmentId: l.asset.departmentId, locationId: l.asset.locationId, amount: D(0) };
          cur.amount = cur.amount.plus(l.amount); dr.set(k, cur);
          cr.set(l.category.accumAccountId!, (cr.get(l.category.accumAccountId!) ?? D(0)).plus(l.amount));
        }
        const j = await postSystemJournal(tx, ctx, {
          source: "fa", journalDate: run.period.endDate, description: `Depreciation ${run.period.name}`,
          sourceDocType: "fa_depreciation", sourceDocNo: `DEPR ${run.period.name}`,
          lines: [
            ...[...dr.values()].map((d) => ({ accountId: d.accountId, debit: d.amount.toFixed(2), departmentId: d.departmentId, locationId: d.locationId, description: `Depreciation ${run.period.name}` })),
            ...[...cr.entries()].map(([accountId, amt]) => ({ accountId, credit: amt.toFixed(2), description: `Depreciation ${run.period.name}` })),
          ],
        });
        journalId = j.id;
      }
      const [r] = await tx.insert(faDepreciationRuns).values({
        companyId: ctx.companyId, periodId, totalAmount: run.total, assetCount: charged.length, journalId, createdBy: ctx.userId,
      }).returning();
      for (const l of run.lines) {
        const accum = D(l.asset.accumulatedDepr).plus(l.amount);
        const full = D(l.asset.cost).minus(l.asset.residualValue).minus(accum).lte(0);
        await tx.update(fixedAssets).set({ accumulatedDepr: accum.toFixed(2), deprThrough: run.period.endDate, status: full ? "fully_depreciated" : "active" })
          .where(eq(fixedAssets.id, l.asset.id));
        if (D(l.amount).gt(0)) await tx.insert(faDepreciation).values({ runId: r.id, assetId: l.asset.id, periodId, amount: l.amount });
      }
      await audit(tx, ctx, { entity: "fa_depreciation_run", entityId: r.id, action: "post", newValues: { period: run.period.name, total: run.total, assets: charged.length } });
      return { runId: r.id, journalId, total: run.total, assets: charged.length };
    });
  } catch (e) { translateDbError(e); }
}

export async function depreciationRuns(ctx: Ctx) {
  return ctx.db.select({ run: faDepreciationRuns, period: periods.name }).from(faDepreciationRuns)
    .innerJoin(periods, eq(periods.id, faDepreciationRuns.periodId))
    .where(eq(faDepreciationRuns.companyId, ctx.companyId)).orderBy(desc(periods.endDate));
}

// ───────────────────────────── Retirement ─────────────────────────────
export async function retireAsset(ctx: Ctx, assetId: number, input: { date: string; proceeds: string; bankAccountId?: number | null; reason: string }) {
  requirePermission(ctx, "fa.manage");
  assert(input.reason?.trim().length >= 5, "Give a reason for the retirement.");
  try {
    return await ctx.db.transaction(async (tx) => {
      const [row] = await tx.select({ a: fixedAssets, c: assetCategories }).from(fixedAssets).innerJoin(assetCategories, eq(assetCategories.id, fixedAssets.categoryId))
        .where(and(eq(fixedAssets.id, assetId), eq(fixedAssets.companyId, ctx.companyId)));
      assert(row, "Asset not found.");
      const { a, c } = row;
      assert(a.status !== "retired", "This asset is already retired.");
      assert(input.date >= a.inServiceDate, "Retirement date is before the in-service date.");
      if (a.method !== "none" && monthIdx(a.inServiceDate) < monthIdx(input.date)) {
        const need = monthEnd(monthIdx(input.date) - 1);
        assert(a.deprThrough && a.deprThrough >= need, `Run depreciation up to ${need} before retiring this asset.`);
      }
      const proceeds = round2(input.proceeds || 0);
      assert(proceeds.gte(0), "Proceeds cannot be negative.");
      let bankGl: number | null = null;
      if (proceeds.gt(0)) {
        assert(input.bankAccountId, "Choose the bank account that received the proceeds.");
        const [b] = await tx.select().from(bankAccounts).where(and(eq(bankAccounts.id, input.bankAccountId), eq(bankAccounts.companyId, ctx.companyId)));
        assert(b, "Bank account not found.");
        bankGl = b.glAccountId;
      }
      const accum = D(a.accumulatedDepr);
      const nbv = D(a.cost).minus(accum);
      const gain = proceeds.minus(nbv);
      const [gainAcc] = await tx.select().from(accounts).where(and(eq(accounts.companyId, ctx.companyId), eq(accounts.code, gain.gte(0) ? GAIN_ON_DISPOSAL : LOSS_ON_DISPOSAL)));
      const seg = { departmentId: a.departmentId, locationId: a.locationId, description: `Retire ${a.number} ${a.description}` };
      const lines = [
        ...(accum.gt(0) ? [{ accountId: c.accumAccountId!, debit: accum.toFixed(2), ...seg }] : []),
        ...(proceeds.gt(0) ? [{ accountId: bankGl!, debit: proceeds.toFixed(2), ...seg }] : []),
        { accountId: c.assetAccountId, credit: D(a.cost).toFixed(2), ...seg },
        ...(gain.gt(0) ? [{ accountId: gainAcc.id, credit: gain.toFixed(2), ...seg }] : []),
        ...(gain.lt(0) ? [{ accountId: gainAcc.id, debit: gain.abs().toFixed(2), ...seg }] : []),
      ];
      // What is left of a revaluation surplus goes straight to retained earnings (IAS 16.41).
      const [left] = await tx.select({ v: sql<string>`coalesce(sum(${faEvents.surplusChange}), 0)` }).from(faEvents).where(eq(faEvents.assetId, a.id));
      if (D(left.v).gt(0)) {
        const equity = await tx.select().from(accounts).where(and(eq(accounts.companyId, ctx.companyId), inArray(accounts.code, ["3040", "3080"])));
        lines.push({ accountId: equity.find((e) => e.code === "3080")!.id, debit: left.v, ...seg }, { accountId: equity.find((e) => e.code === "3040")!.id, credit: left.v, ...seg });
      }
      const j = await postSystemJournal(tx, ctx, {
        source: "fa", journalDate: input.date, description: `Asset retirement ${a.number}: ${input.reason.trim()}`,
        sourceDocType: "fa_retirement", sourceDocId: a.id, sourceDocNo: a.number, lines,
      });
      await tx.update(fixedAssets).set({ status: "retired", retiredOn: input.date, proceeds: proceeds.toFixed(2), retirementJournalId: j.id }).where(eq(fixedAssets.id, a.id));
      await audit(tx, ctx, { entity: "fixed_asset", entityId: a.id, action: "retire", newValues: { ...input, nbv: nbv.toFixed(2), gainLoss: gain.toFixed(2) }, reason: input.reason });
      return { journalId: j.id, gainLoss: gain.toFixed(2) };
    });
  } catch (e) { translateDbError(e); }
}

// ───────────────────────────── Inquiry and register ─────────────────────────────
export async function listAssets(ctx: Ctx, filter: { status?: string; categoryId?: number } = {}) {
  return ctx.db.select({
    a: fixedAssets, category: assetCategories.name, categoryCode: assetCategories.code, taxRate: assetCategories.taxRate,
    department: departments.code, location: locations.code,
  }).from(fixedAssets).innerJoin(assetCategories, eq(assetCategories.id, fixedAssets.categoryId))
    .leftJoin(departments, eq(departments.id, fixedAssets.departmentId)).leftJoin(locations, eq(locations.id, fixedAssets.locationId))
    .where(and(eq(fixedAssets.companyId, ctx.companyId),
      filter.status ? eq(fixedAssets.status, filter.status as Asset["status"]) : undefined,
      filter.categoryId ? eq(fixedAssets.categoryId, filter.categoryId) : undefined))
    .orderBy(asc(fixedAssets.number));
}

export async function getAsset(ctx: Ctx, id: number) {
  const [row] = await ctx.db.select({ a: fixedAssets, c: assetCategories, vendor: parties.legalName, department: departments.name, location: locations.name, billNo: apBills.number })
    .from(fixedAssets).innerJoin(assetCategories, eq(assetCategories.id, fixedAssets.categoryId))
    .leftJoin(parties, eq(parties.id, fixedAssets.vendorId)).leftJoin(departments, eq(departments.id, fixedAssets.departmentId))
    .leftJoin(locations, eq(locations.id, fixedAssets.locationId)).leftJoin(apBills, eq(apBills.id, fixedAssets.apBillId))
    .where(and(eq(fixedAssets.id, id), eq(fixedAssets.companyId, ctx.companyId)));
  if (!row) return null;
  const history = await ctx.db.select({ period: periods.name, endDate: periods.endDate, amount: faDepreciation.amount, journalId: faDepreciationRuns.journalId })
    .from(faDepreciation).innerJoin(periods, eq(periods.id, faDepreciation.periodId)).innerJoin(faDepreciationRuns, eq(faDepreciationRuns.id, faDepreciation.runId))
    .where(eq(faDepreciation.assetId, id)).orderBy(asc(periods.endDate));
  return { ...row, history };
}

/**
 * Tax written-down value under the Income Tax Ordinance 2001 (s.22 normal depreciation on WDV at the
 * Third Schedule rate, a full year's allowance in the tax year of first use; initial allowance under
 * s.23 is not modelled) [verify treatment with your tax adviser]. Tax year = fiscal year ending 30 June.
 */
export function taxWdv(cost: string, taxRate: string | null, inServiceDate: string, asOf: string) {
  const taxYear = (d: string) => (Number(d.slice(5, 7)) >= 7 ? Number(d.slice(0, 4)) + 1 : Number(d.slice(0, 4)));
  if (!taxRate || D(taxRate).isZero()) return { wdvOpening: D(cost).toFixed(2), currentYear: "0.00", wdvClosing: D(cost).toFixed(2) };
  const first = taxYear(inServiceDate), current = taxYear(asOf);
  let wdv = D(cost);
  for (let y = first; y < current; y++) wdv = wdv.minus(round2(wdv.times(taxRate).div(100)));
  const cy = current >= first ? round2(wdv.times(taxRate).div(100)) : D(0);
  return { wdvOpening: wdv.toFixed(2), currentYear: cy.toFixed(2), wdvClosing: wdv.minus(cy).toFixed(2) };
}

/** Cost for tax: a revaluation changes the books, not what the tax law allows. */
export async function taxCosts(ctx: Ctx) {
  const up = await ctx.db.select({ id: faEvents.assetId, v: faEvents.costChange }).from(faEvents).innerJoin(fixedAssets, eq(fixedAssets.id, faEvents.assetId)).where(and(eq(fixedAssets.companyId, ctx.companyId), eq(faEvents.kind, "revalue")));
  return (a: Pick<Asset, "id" | "cost">) => D(a.cost).minus(sum(up.filter((e) => e.id === a.id).map((e) => e.v))).toFixed(2);
}

export async function assetRegister(ctx: Ctx, asOf: string) {
  const taxCost = await taxCosts(ctx);
  const rows = await listAssets(ctx);
  const lines = rows.filter((r) => r.a.inServiceDate <= asOf).map((r) => {
    const retired = r.a.status === "retired" && r.a.retiredOn! <= asOf;
    const nbv = retired ? D(0) : D(r.a.cost).minus(r.a.accumulatedDepr);
    return { ...r, retired, nbv: nbv.toFixed(2), tax: retired ? null : taxWdv(taxCost(r.a), r.taxRate, r.a.inServiceDate, asOf) };
  });
  const live = lines.filter((l) => !l.retired);
  return {
    lines,
    totals: {
      cost: sum(live.map((l) => l.a.cost)).toFixed(2), accum: sum(live.map((l) => l.a.accumulatedDepr)).toFixed(2), nbv: sum(live.map((l) => l.nbv)).toFixed(2),
      taxWdv: sum(live.map((l) => l.tax?.wdvClosing ?? 0)).toFixed(2),
    },
  };
}
