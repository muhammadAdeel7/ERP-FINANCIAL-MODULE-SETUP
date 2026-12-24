/**
 * Accounts Payable — vendor bills and debit notes (PDF §4.3, §11.2, §16.2, §16.4).
 *
 * At bill entry the engine decides input-tax creditability. Non-creditable tax is capitalised into
 * the asset when the line is a fixed asset, otherwise expensed to 5070. Services from non-residents
 * are reverse-charged: the tax is owed to the province (2200), not to the vendor.
 * Withholding is computed later, at payment time (payments.ts).
 */
import { and, eq, inArray } from "drizzle-orm";
import { accounts, apBillLines, apBills, documentTaxLines, items, purchaseOrderLines } from "@/db/schema";
import type { Tx } from "@/db/client";
import type { Ctx } from "../core/context";
import { DomainError, assert, translateDbError } from "../core/errors";
import { audit } from "../core/audit";
import { nextNumber } from "../core/sequences";
import { requirePermission } from "../core/permissions";
import { SYS, accountByCode, addDays, getParty, partySnapshot, taxProfile } from "../core/lookup";
import { D, round2, sum } from "../money";
import { determineLineTaxes, TaxDeterminationError, type Province, type SupplyKind, type TaxCategory, type TaxLineResult } from "../tax/engine";
import { loadTaxCodes } from "../tax/repo";
import { applyTaxOverrides, effectiveOverrides, type TaxOverrides } from "../tax/overrides";
import { assertTaxPeriodsOpen, fiscalYearForDate, openPeriodForDate } from "../gl/periods";
import { postSystemJournal, reverseJournalTx, stockAccountIds, type JournalLineInput } from "../gl/journals";
import { isStocked, linkJournal, purchaseMoveIds, purchaseStock, undoMoves } from "../inv/stock";
import { matchBill, unbilledLines, unmatchBill } from "./purchase-orders";

export interface BillLineInput {
  itemId?: number | null;
  description: string;
  kind?: SupplyKind;
  taxCategory?: TaxCategory;
  quantity: string | number;
  unitPrice: string | number;
  retailPrice?: string | number | null;
  accountId?: number | null;
  /** The purchase order line this bill line is matched to. */
  poLineId?: number | null;
}

export interface BillInput {
  poId?: number | null;
  docType?: "bill" | "debit_note";
  vendorId: number;
  billDate: string;
  dueDate?: string | null;
  supplierInvoiceNo: string;
  supplierFbrInvoiceNo?: string | null;
  placeOfSupply?: Province | null;
  locationId?: number | null;
  departmentId?: number | null;
  projectId?: number | null;
  originalBillId?: number | null;
  whtCategoryId?: number | null;
  notes?: string | null;
  /** On a debit note: goods kept in stock went back to the supplier. False = only the price is reduced. */
  goodsMoved?: boolean;
  /** Manual tax amounts ("lineNo:taxCode" → amount). Leave empty for automatic tax. */
  taxOverrides?: TaxOverrides | null;
  taxOverrideReason?: string | null;
  lines: BillLineInput[];
}

type ResolvedLine = {
  itemId: number | null; description: string; kind: SupplyKind; taxCategory: TaxCategory; taxCodeOverride: string | null;
  quantity: string; unitPrice: string; retailPrice: string | null; amount: string; accountId: number; poLineId: number | null;
};

/** Items on a debit note whose original bill never brought them into stock (it was posted before stock was turned on): they follow that bill's account. */
async function neverStocked(tx: Tx, docType: string | undefined, originalBillId: number | null | undefined, itemIds: (number | null | undefined)[]) {
  const out = new Set<number>();
  if (docType === "debit_note" && originalBillId) for (const id of new Set(itemIds)) if (id && !(await purchaseMoveIds(tx, originalBillId, id)).length) out.add(id);
  return out;
}

async function resolveLines(tx: Tx, ctx: Ctx, input: BillInput): Promise<ResolvedLine[]> {
  assert(input.lines.length > 0, "Add at least one line.");
  const ids = input.lines.map((l) => l.itemId).filter((x): x is number => !!x);
  const itemRows = ids.length ? await tx.select().from(items).where(and(eq(items.companyId, ctx.companyId), inArray(items.id, ids))) : [];
  const map = new Map(itemRows.map((i) => [i.id, i])), stockAccounts = await stockAccountIds(tx, ctx.companyId), outside = await neverStocked(tx, input.docType, input.originalBillId, ids);
  return input.lines.map((l, i) => {
    const item = l.itemId ? map.get(l.itemId) : undefined;
    const kind = l.kind ?? item?.kind;
    assert(kind, `Line ${i + 1}: choose goods or service.`);
    // Goods kept in stock always go to their stock account (or clear the goods-received account when matched to an order).
    const inStock = isStocked(item) && !outside.has(item.id);
    const accountId = inStock && !l.poLineId ? item.inventoryAccountId : l.accountId ?? item?.expenseAccountId;
    assert(accountId, `Line ${i + 1}: choose the expense or asset account.`);
    assert(inStock || !stockAccounts.has(accountId), `Line ${i + 1}: that account is kept by the stock records. Choose an item that is kept in stock, or another account.`);
    const qty = D(l.quantity), price = D(l.unitPrice);
    assert(qty.gt(0) && price.gte(0), `Line ${i + 1}: quantity must be positive and price non-negative.`);
    const retail = l.retailPrice ?? item?.retailPrice ?? null;
    return {
      itemId: item?.id ?? null, description: l.description?.trim() || item?.name || "", kind,
      taxCategory: l.taxCategory ?? item?.taxCategory ?? "standard", taxCodeOverride: item?.taxCodeOverride ?? null,
      quantity: qty.toFixed(4), unitPrice: price.toFixed(4), retailPrice: retail != null ? D(retail).toFixed(2) : null,
      amount: round2(qty.times(price)).toFixed(2), accountId, poLineId: l.poLineId ?? null,
    };
  });
}

async function computeTaxes(tx: Tx, ctx: Ctx, input: BillInput, lines: ResolvedLine[], taxDate: string) {
  const vendor = await getParty(tx, ctx.companyId, input.vendorId);
  assert(vendor.isVendor, `${vendor.legalName} is not set up as a vendor.`);
  const codes = await loadTaxCodes(tx, ctx.companyId);
  const placeOfSupply = (input.placeOfSupply ?? (vendor.isNonResident ? "sindh" : vendor.province)) as Province;
  const raw = lines.map((l, i) => {
    try {
      return determineLineTaxes({
        direction: "purchase", date: taxDate, placeOfSupply, party: taxProfile(vendor),
        line: { kind: l.kind, taxCategory: l.taxCategory, taxCodeOverride: l.taxCodeOverride, amount: l.amount, quantity: l.quantity, retailPrice: l.retailPrice },
      }, codes);
    } catch (e) {
      if (e instanceof TaxDeterminationError) throw new DomainError(`Line ${i + 1}: ${e.message}`, "tax");
      throw e;
    }
  });
  const perLine = applyTaxOverrides(raw, input.taxOverrides, input.taxOverrideReason);
  const subtotal = sum(lines.map((l) => l.amount));
  const vendorTax = sum(perLine.flatMap((p) => p.taxes.filter((t) => !t.isReverseCharge).map((t) => t.amount)));
  const rcTax = sum(perLine.flatMap((p) => p.taxes.filter((t) => t.isReverseCharge).map((t) => t.amount)));
  return { vendor, placeOfSupply, perLine, subtotal, vendorTax, rcTax, total: subtotal.plus(vendorTax) };
}

/** Supplier-invoice validation (PDF §4.3): warnings shown before input tax is claimed. */
function validationWarnings(vendor: Awaited<ReturnType<typeof getParty>>, input: BillInput, perLine: { taxes: TaxLineResult[] }[], asOf: string) {
  const w: string[] = [];
  const claimsGoodsInput = perLine.some((p) => p.taxes.some((t) => t.jurisdiction === "FBR" && t.creditable && D(t.amount).gt(0)));
  if (claimsGoodsInput && !input.supplierFbrInvoiceNo) w.push("No FBR invoice number from the supplier: input tax may be disallowed in matching.");
  if (vendor.onSimulatedInvoiceRegister) w.push("Supplier is on FBR's simulated-invoice register: input tax blocked.");
  if (vendor.atlStatus === "inactive") w.push("Supplier is inactive on the ATL: input tax blocked and higher withholding applies.");
  if (!vendor.atlCheckedOn) w.push("Supplier ATL status has never been checked.");
  else if (Date.parse(asOf) - Date.parse(vendor.atlCheckedOn) > 31 * 86400000) w.push(`Supplier ATL status last checked on ${vendor.atlCheckedOn}; re-check before paying.`);
  return w;
}

async function originalFor(tx: Tx, ctx: Ctx, input: BillInput) {
  if ((input.docType ?? "bill") === "bill") return null;
  assert(input.originalBillId, "A debit note must reference the original bill.");
  const [orig] = await tx.select().from(apBills).where(and(eq(apBills.id, input.originalBillId), eq(apBills.companyId, ctx.companyId)));
  assert(orig && orig.docType === "bill" && orig.status === "posted" && orig.vendorId === input.vendorId, "The original must be a posted bill from the same vendor.");
  return orig;
}

export async function previewBill(ctx: Ctx, input: BillInput) {
  return ctx.db.transaction(async (tx) => {
    const orig = await originalFor(tx, ctx, input);
    const lines = await resolveLines(tx, ctx, input);
    const r = await computeTaxes(tx, ctx, input, lines, orig?.billDate ?? input.billDate);
    return {
      subtotal: r.subtotal.toFixed(2), vendorTax: r.vendorTax.toFixed(2), reverseChargeTax: r.rcTax.toFixed(2), total: r.total.toFixed(2),
      taxes: r.perLine.flatMap((p, i) => p.taxes.map((t) => ({ line: i + 1, code: t.taxCode.code, version: t.taxCode.version, jurisdiction: t.jurisdiction, base: t.baseAmount, rate: t.rate, amount: t.amount, autoAmount: t.autoAmount, overridden: t.overridden, creditable: t.creditable, reverseCharge: t.isReverseCharge, reasons: t.reasons }))),
      notes: r.perLine.flatMap((p, i) => p.notes.map((n) => `Line ${i + 1}: ${n}`)),
      warnings: validationWarnings(r.vendor, input, r.perLine, input.billDate),
    };
  });
}

async function writeDraft(tx: Tx, ctx: Ctx, input: BillInput, existingId?: number) {
  assert(input.supplierInvoiceNo?.trim(), "Enter the supplier's invoice number.");
  const orig = await originalFor(tx, ctx, input);
  const lines = await resolveLines(tx, ctx, input);
  const r = await computeTaxes(tx, ctx, input, lines, orig?.billDate ?? input.billDate);
  const docType = input.docType ?? "bill";
  const values = {
    docType, vendorId: input.vendorId, billDate: input.billDate, dueDate: input.dueDate || addDays(input.billDate, r.vendor.paymentTermsDays),
    supplierInvoiceNo: input.supplierInvoiceNo.trim(), supplierFbrInvoiceNo: input.supplierFbrInvoiceNo ?? null, placeOfSupply: r.placeOfSupply,
    locationId: input.locationId ?? null, departmentId: input.departmentId ?? null, projectId: input.projectId ?? null, originalBillId: orig?.id ?? null, goodsMoved: input.goodsMoved ?? true,
    whtCategoryId: input.whtCategoryId ?? r.vendor.defaultWhtCategoryId ?? null, notes: input.notes ?? null,
    subtotal: r.subtotal.toFixed(2), taxTotal: r.vendorTax.toFixed(2), total: r.total.toFixed(2),
    validationWarnings: validationWarnings(r.vendor, input, r.perLine, input.billDate),
    taxOverrides: effectiveOverrides(r.perLine), taxOverrideReason: effectiveOverrides(r.perLine) ? input.taxOverrideReason?.trim() ?? null : null,
  };
  let id = existingId;
  if (id) {
    await tx.update(apBills).set(values).where(eq(apBills.id, id));
    await tx.delete(apBillLines).where(eq(apBillLines.billId, id));
  } else {
    const fy = await fiscalYearForDate(tx, ctx.companyId, input.billDate);
    const number = await nextNumber(tx, ctx.companyId, docType === "bill" ? "ap_bill" : "ap_debit_note", fy.taxYear);
    [{ id }] = await tx.insert(apBills).values({ ...values, poId: input.poId ?? null, companyId: ctx.companyId, number, createdBy: ctx.userId }).returning({ id: apBills.id });
  }
  await tx.insert(apBillLines).values(lines.map((l, i) => ({
    billId: id!, lineNo: i + 1, itemId: l.itemId, description: l.description, kind: l.kind, taxCategory: l.taxCategory,
    quantity: l.quantity, unitPrice: l.unitPrice, retailPrice: l.retailPrice, amount: l.amount, accountId: l.accountId, poLineId: l.poLineId,
  })));
  return id!;
}

export async function createBill(ctx: Ctx, input: BillInput) {
  requirePermission(ctx, "ap.post");
  try {
    return await ctx.db.transaction(async (tx) => {
      const id = await writeDraft(tx, ctx, input);
      await audit(tx, ctx, { entity: "ap_bill", entityId: id, action: "create", newValues: input });
      return id;
    });
  } catch (e) { translateDbError(e); }
}

/** Draft bill for everything received on an order and not yet billed. */
export async function createBillFromPo(ctx: Ctx, poId: number, input: { billDate: string; supplierInvoiceNo: string; supplierFbrInvoiceNo?: string | null }) {
  const { po, lines } = await unbilledLines(ctx.db, ctx, poId);
  assert(lines.length, "Nothing received on this order is waiting for a bill.");
  return createBill(ctx, { vendorId: po.vendorId, poId, locationId: po.locationId, departmentId: po.departmentId, notes: `From ${po.number}`, ...input, lines });
}

/** Draft debit note against a posted bill: goods sent back, or a price reduction agreed. */
export async function createSupplierNote(ctx: Ctx, billId: number, i: { date: string; noteNo: string; goodsMoved: boolean; lines: { lineId: number; quantity: string; unitPrice: string }[] }) {
  const data = await getBill(ctx, billId); assert(data && data.bill.docType === "bill" && data.bill.status === "posted", "Choose a posted bill.");
  assert(i.lines.length, "Enter a quantity on at least one line.");
  const b = data.bill, po = await ctx.db.select().from(purchaseOrderLines).where(inArray(purchaseOrderLines.id, [-1, ...data.lines.map(({ line }) => line.poLineId ?? -1)]));
  return createBill(ctx, { docType: "debit_note", originalBillId: billId, vendorId: b.vendorId, billDate: i.date, supplierInvoiceNo: i.noteNo, supplierFbrInvoiceNo: b.supplierFbrInvoiceNo, placeOfSupply: b.placeOfSupply as Province, locationId: b.locationId, departmentId: b.departmentId, projectId: b.projectId,
    whtCategoryId: b.whtCategoryId, notes: `Against ${b.number}`, goodsMoved: i.goodsMoved, lines: i.lines.map((x) => {
      const l = data.lines.find(({ line }) => line.id === x.lineId)?.line; assert(l, "That line is not on this bill.");
      assert(/^\d+(\.\d{1,4})?$/.test(x.quantity) && D(x.quantity).lte(l.quantity), `Line ${l.lineNo}: enter a quantity up to ${D(l.quantity).toString()}.`);
      assert(/^\d+(\.\d{1,4})?$/.test(x.unitPrice) && D(x.unitPrice).lte(l.unitPrice), `Line ${l.lineNo}: the price cannot be more than the ${D(l.unitPrice).toString()} billed.`);
      return { itemId: l.itemId, description: l.description, kind: l.kind, taxCategory: l.taxCategory, quantity: x.quantity, unitPrice: x.unitPrice, retailPrice: l.retailPrice, accountId: po.find((p) => p.id === l.poLineId)?.accountId ?? l.accountId };
    }) });
}

/** An approver accepts a price outside the matching tolerance, for the bill as it stands now. */
export async function acceptPriceDifference(ctx: Ctx, id: number, reason: string) {
  requirePermission(ctx, "po.approve");
  assert(reason?.trim(), "Say why the price difference is accepted.");
  return ctx.db.transaction(async (tx) => {
    const [b] = await tx.select().from(apBills).where(and(eq(apBills.id, id), eq(apBills.companyId, ctx.companyId)));
    assert(b?.poId && b.status === "draft", "Only a draft bill matched to an order needs this.");
    assert(b.createdBy !== ctx.userId, "You entered this bill, so someone else must accept the difference.");
    await tx.update(apBills).set({ matchApprovedBy: ctx.userId }).where(eq(apBills.id, id));
    await audit(tx, ctx, { entity: "ap_bill", entityId: id, action: "approve", newValues: { number: b.number, priceDifference: "accepted" }, reason });
  });
}

export async function updateDraftBill(ctx: Ctx, id: number, input: BillInput) {
  requirePermission(ctx, "ap.post");
  try {
    return await ctx.db.transaction(async (tx) => {
      const [b] = await tx.select().from(apBills).where(and(eq(apBills.id, id), eq(apBills.companyId, ctx.companyId)));
      assert(b && b.status === "draft", "Only draft bills can be edited.");
      // A debit note stays one, against the same bill.
      if (b.docType === "debit_note") input = { ...input, docType: "debit_note", originalBillId: b.originalBillId, goodsMoved: b.goodsMoved };
      if (b.poId) {
        // The match to the order stays with its line: quantities and prices may change, lines and accounts may not.
        const old = await tx.select().from(apBillLines).where(eq(apBillLines.billId, id)).orderBy(apBillLines.lineNo);
        assert(old.length === input.lines.length && b.vendorId === input.vendorId, "This bill is matched to a purchase order: its supplier and lines cannot be added or removed.");
        input = { ...input, lines: input.lines.map((l, i) => ({ ...l, poLineId: old[i].poLineId, accountId: old[i].accountId })) };
        // An accepted price difference applied to the old prices only.
        await tx.update(apBills).set({ matchApprovedBy: null }).where(eq(apBills.id, id));
      }
      await writeDraft(tx, ctx, input, id);
      const [after] = await tx.select().from(apBills).where(eq(apBills.id, id));
      await audit(tx, ctx, { entity: "ap_bill", entityId: id, action: "update", oldValues: b, newValues: { ...after, lines: input.lines } });
    });
  } catch (e) { translateDbError(e); }
}

export async function postBill(ctx: Ctx, id: number) {
  requirePermission(ctx, "ap.post");
  try {
    return await ctx.db.transaction(async (tx) => {
      const [bill] = await tx.select().from(apBills).where(and(eq(apBills.id, id), eq(apBills.companyId, ctx.companyId)));
      assert(bill, "Bill not found.");
      assert(bill.status === "draft", `Bill ${bill.number} is already ${bill.status}.`);
      const dbLines = await tx.select().from(apBillLines).where(eq(apBillLines.billId, id)).orderBy(apBillLines.lineNo);
      const input: BillInput = { ...bill, docType: bill.docType === "debit_note" ? "debit_note" : "bill", lines: [] };
      const orig = await originalFor(tx, ctx, input);
      const itemRows = await tx.select().from(items).where(eq(items.companyId, ctx.companyId));
      const outside = await neverStocked(tx, bill.docType, bill.originalBillId, dbLines.map((l) => l.itemId));
      const stocked = new Map(itemRows.filter(isStocked).filter((i) => !outside.has(i.id)).map((i) => [i.id, i])), stockAccounts = await stockAccountIds(tx, ctx.companyId);
      for (const l of dbLines) { // the item may have been put into stock after the draft was written
        const item = l.itemId ? stocked.get(l.itemId) : undefined;
        if (item && !l.poLineId && l.accountId !== item.inventoryAccountId) { l.accountId = item.inventoryAccountId; await tx.update(apBillLines).set({ accountId: l.accountId }).where(eq(apBillLines.id, l.id)); }
        assert(item || !stockAccounts.has(l.accountId), `Line ${l.lineNo}: that account is kept by the stock records. Choose an item that is kept in stock, or another account.`);
      }
      const overrides = new Map(itemRows.map((i) => [i.id, i.taxCodeOverride]));
      const lines: ResolvedLine[] = dbLines.map((l) => ({ ...l, taxCodeOverride: l.itemId ? overrides.get(l.itemId) ?? null : null }));
      const r = await computeTaxes(tx, ctx, input, lines, orig?.billDate ?? bill.billDate);
      const period = await openPeriodForDate(tx, ctx.companyId, bill.billDate);
      await assertTaxPeriodsOpen(tx, ctx.companyId, period.id, [...new Set(r.perLine.flatMap((p) => p.taxes.map((t) => t.jurisdiction)))]);

      // Three-way match against the purchase order, if the bill came from one.
      const match = bill.docType === "bill" ? await matchBill(tx, bill, dbLines) : new Map() as Awaited<ReturnType<typeof matchBill>>;
      const lineAccounts = await tx.select().from(accounts).where(and(eq(accounts.companyId, ctx.companyId), inArray(accounts.id, [...lines.map((l) => l.accountId), ...[...match.values()].map((m) => m.poAccountId)])));
      const accMap = new Map(lineAccounts.map((a) => [a.id, a]));
      const nonCred = await accountByCode(tx, ctx.companyId, SYS.NON_CREDITABLE_TAX);
      const rcPayable = await accountByCode(tx, ctx.companyId, SYS.REVERSE_CHARGE_PAYABLE);

      /** Where a tax amount is debited. Non-creditable tax on a fixed asset is capitalised (PDF §16.4). */
      const debitAccountFor = (t: TaxLineResult, lineAccountId: number) => {
        if (t.creditable) return t.taxCode.inputAccountId!;
        return accMap.get(lineAccountId)?.class === "asset" ? lineAccountId : nonCred.id;
      };

      // Tax that cannot be claimed follows the ordered account, not the clearing account the matched line posts to.
      const taxRows = r.perLine.flatMap((p, i) => p.taxes.map((t) => ({ t, line: { ...dbLines[i], accountId: match.get(dbLines[i].lineNo)?.poAccountId ?? dbLines[i].accountId } })));
      if (taxRows.length) {
        await tx.insert(documentTaxLines).values(taxRows.map(({ t, line }) => ({
          companyId: ctx.companyId, docType: "ap_bill", docId: id, docLineId: line.id, taxCodeId: t.taxCode.id, taxCode: t.taxCode.code,
          ruleVersion: t.taxCode.version, taxType: t.taxType, jurisdiction: t.jurisdiction, taxCategory: t.taxCategory,
          baseAmount: t.baseAmount, rate: t.rate, amount: t.amount, creditable: t.creditable, isReverseCharge: t.isReverseCharge,
          accountId: debitAccountFor(t, line.accountId), reasons: t.reasons,
        })));
      }

      // Bill: Dr expense/asset, Dr input tax (or non-creditable), Cr AP; reverse charge also Cr 2200.
      // Debit note (purchase return): mirror image.
      const sign = bill.docType === "debit_note" ? -1 : 1;
      const side = (amt: string, natural: "dr" | "cr") => ((natural === "dr") === (sign === 1) ? { debit: amt } : { credit: amt });
      const seg = { locationId: bill.locationId, departmentId: bill.departmentId, partyId: bill.vendorId };
      const ap = await accountByCode(tx, ctx.companyId, SYS.AP_CONTROL);
      const jl: JournalLineInput[] = [
        ...lines.flatMap((l, i) => {
          const m = match.get(dbLines[i].lineNo);
          if (!m || m.isAsset) return [{ accountId: l.accountId, ...side(l.amount, "dr"), description: l.description, ...seg }];
          const diff = D(m.difference);
          return [{ accountId: l.accountId, debit: m.clear, description: l.description, ...seg },
            ...(diff.isZero() ? [] : [{ accountId: m.poAccountId, ...(diff.gt(0) ? { debit: diff.toFixed(2) } : { credit: diff.abs().toFixed(2) }), description: `Price difference: ${l.description}`, ...seg }])];
        }),
        ...taxRows.filter(({ t }) => D(t.amount).gt(0)).flatMap(({ t, line }) => {
          const desc = `${t.taxCode.code} v${t.taxCode.version} @ ${D(t.rate).toString()}%${t.creditable ? "" : " (not creditable)"}`;
          const dr: JournalLineInput = { accountId: debitAccountFor(t, line.accountId), ...side(t.amount, "dr"), description: desc, taxType: t.taxType, jurisdiction: t.jurisdiction, ...seg };
          if (!t.isReverseCharge) return [dr];
          return [dr, { accountId: rcPayable.id, ...side(t.amount, "cr"), description: `Reverse charge ${desc}`, taxType: t.taxType, jurisdiction: t.jurisdiction, ...seg }];
        }),
        { accountId: ap.id, ...side(r.total.toFixed(2), "cr"), description: `${r.vendor.legalName} inv ${bill.supplierInvoiceNo}`, ...seg },
      ];
      // Stock: a direct bill brings goods in; a matched bill only corrects their cost; a debit note sends them back or lowers their cost.
      const doc = { docType: "ap_bill" as const, docId: id, docNo: bill.number };
      const stockLines = dbLines.flatMap((l, i) => {
        if (!l.itemId || !stocked.has(l.itemId)) return [];
        const m = match.get(l.lineNo), notClaimed = sum(r.perLine[i].taxes.filter((t) => !t.creditable).map((t) => t.amount));
        return [{ itemId: l.itemId, quantity: l.quantity, description: l.description, posted: D(m ? m.difference : l.amount).plus(notClaimed).times(sign), poLineId: m ? l.poLineId : null }];
      });
      jl.push(...await purchaseStock(tx, ctx, { doc, date: bill.billDate, seg, kind: bill.docType === "bill" ? "bill" : bill.goodsMoved ? "return" : "price", originalBillId: orig?.id, lines: stockLines }));
      const j = await postSystemJournal(tx, ctx, {
        journalDate: bill.billDate, source: "ap", description: `${bill.docType === "bill" ? "Bill" : "Debit note"} ${bill.number} — ${r.vendor.legalName} (${bill.supplierInvoiceNo})`,
        sourceDocType: "ap_bill", sourceDocId: id, sourceDocNo: bill.number, projectId: bill.projectId, lines: jl,
      });
      await linkJournal(tx, doc, j.id);
      await tx.update(apBills).set({
        status: "posted", journalId: j.id, postedBy: ctx.userId, postedAt: new Date(),
        subtotal: r.subtotal.toFixed(2), taxTotal: r.vendorTax.toFixed(2), total: r.total.toFixed(2),
        vendorSnapshot: partySnapshot(r.vendor), validationWarnings: validationWarnings(r.vendor, input, r.perLine, bill.billDate),
      }).where(eq(apBills.id, id));
      if (orig) {
        assert(D(orig.total).minus(orig.amountPaid).gte(r.total), `Debit note exceeds the open balance of ${orig.number}.`);
        await tx.update(apBills).set({ amountPaid: D(orig.amountPaid).plus(r.total).toFixed(2) }).where(eq(apBills.id, orig.id));
      }
      await audit(tx, ctx, { entity: "ap_bill", entityId: id, action: "post", newValues: { journal: j.number, total: r.total.toFixed(2) } });
      return { journalId: j.id, journalNumber: j.number };
    });
  } catch (e) { translateDbError(e); }
}

export async function cancelBill(ctx: Ctx, id: number, reason: string, date?: string) {
  requirePermission(ctx, "ap.post");
  assert(reason?.trim(), "A reason is required.");
  try {
    return await ctx.db.transaction(async (tx) => {
      const [b] = await tx.select().from(apBills).where(and(eq(apBills.id, id), eq(apBills.companyId, ctx.companyId)));
      assert(b, "Bill not found.");
      if (b.status === "draft") {
        await tx.delete(apBills).where(eq(apBills.id, id));
        await audit(tx, ctx, { entity: "ap_bill", entityId: id, action: "discard", reason });
        return;
      }
      assert(b.status === "posted", "Bill is already cancelled.");
      assert(D(b.amountPaid).isZero(), "Bill has payments or debit notes allocated. Reverse those first.");
      const rev = await reverseJournalTx(tx, ctx, b.journalId!, date ?? b.billDate, `Cancel ${b.number}: ${reason}`);
      await undoMoves(tx, ctx, { docType: "ap_bill", docId: id, docNo: b.number }, date ?? b.billDate, rev.id);
      if (b.poId) await unmatchBill(tx, id);
      await tx.update(apBills).set({ status: "cancelled" }).where(eq(apBills.id, id));
      await audit(tx, ctx, { entity: "ap_bill", entityId: id, action: "cancel", reason });
    });
  } catch (e) { translateDbError(e); }
}

export async function getBill(ctx: Ctx, id: number) {
  const [bill] = await ctx.db.select().from(apBills).where(and(eq(apBills.id, id), eq(apBills.companyId, ctx.companyId)));
  if (!bill) return null;
  const lines = await ctx.db.select({ line: apBillLines, account: accounts }).from(apBillLines)
    .innerJoin(accounts, eq(accounts.id, apBillLines.accountId)).where(eq(apBillLines.billId, id)).orderBy(apBillLines.lineNo);
  const taxes = await ctx.db.select().from(documentTaxLines)
    .where(and(eq(documentTaxLines.companyId, ctx.companyId), eq(documentTaxLines.docType, "ap_bill"), eq(documentTaxLines.docId, id)));
  return { bill, lines, taxes };
}
