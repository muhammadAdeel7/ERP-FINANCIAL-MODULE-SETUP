/**
 * Accounts Receivable — invoices, debit notes and credit notes (PDF §4.4, §11.1).
 *
 * Lifecycle: draft (editable, taxes previewed) → posted (taxes frozen as document_tax_lines, GL journal
 * posted, e-invoice status "pending") → e-invoice accepted (FBR number + QR). Posted invoices are never
 * edited: corrections go through credit/debit notes that reference the original invoice.
 */
import { and, eq, inArray } from "drizzle-orm";
import { accounts, arInvoiceLines, arInvoices, documentTaxLines, items } from "@/db/schema";
import type { Tx } from "@/db/client";
import type { Ctx } from "../core/context";
import { DomainError, assert, translateDbError } from "../core/errors";
import { audit } from "../core/audit";
import { nextNumber } from "../core/sequences";
import { requirePermission } from "../core/permissions";
import { SYS, accountByCode, addDays, getParty, partySnapshot, taxProfile } from "../core/lookup";
import { D, round2, sum } from "../money";
import { determineLineTaxes, TaxDeterminationError, type TaxLineResult, type Province, type SaleTxnType, type TaxCategory, type SupplyKind } from "../tax/engine";
import { loadTaxCodes } from "../tax/repo";
import { applyTaxOverrides, effectiveOverrides, type TaxOverrides } from "../tax/overrides";
import { fiscalYearForDate, openPeriodForDate, assertTaxPeriodsOpen } from "../gl/periods";
import { postSystemJournal, reverseJournalTx, type JournalLineInput } from "../gl/journals";
import { linkJournal, salesStock, undoMoves } from "../inv/stock";

export interface InvoiceLineInput {
  itemId?: number | null;
  description: string;
  kind?: SupplyKind;
  taxCategory?: TaxCategory;
  hsCode?: string | null;
  uom?: string | null;
  quantity: string | number;
  unitPrice: string | number;
  retailPrice?: string | number | null;
  accountId?: number | null;
}

export interface InvoiceInput {
  docType?: "invoice" | "credit_note" | "debit_note";
  txnType?: SaleTxnType;
  customerId: number;
  invoiceDate: string;
  dueDate?: string | null;
  placeOfSupply?: Province | null;
  locationId?: number | null;
  departmentId?: number | null;
  projectId?: number | null;
  originalInvoiceId?: number | null;
  reference?: string | null;
  notes?: string | null;
  /** Whether goods kept in stock leave or come back with this document. Default: yes, except on a debit note. */
  goodsMoved?: boolean;
  /** Manual tax amounts ("lineNo:taxCode" → amount). Leave empty for automatic tax. */
  taxOverrides?: TaxOverrides | null;
  taxOverrideReason?: string | null;
  lines: InvoiceLineInput[];
}

type ResolvedLine = {
  itemId: number | null; description: string; kind: SupplyKind; taxCategory: TaxCategory; taxCodeOverride: string | null;
  hsCode: string | null; uom: string | null; quantity: string; unitPrice: string; retailPrice: string | null; amount: string; accountId: number;
};

/** Fill line defaults from the item master and choose the revenue account. */
async function resolveLines(tx: Tx, ctx: Ctx, input: InvoiceInput): Promise<ResolvedLine[]> {
  assert(input.lines.length > 0, "Add at least one line.");
  const itemIds = input.lines.map((l) => l.itemId).filter((x): x is number => !!x);
  const itemRows = itemIds.length ? await tx.select().from(items).where(and(eq(items.companyId, ctx.companyId), inArray(items.id, itemIds))) : [];
  const itemMap = new Map(itemRows.map((i) => [i.id, i]));
  const docType = input.docType ?? "invoice";
  const txn = input.txnType ?? "sale";
  const defaults = {
    goods: (await accountByCode(tx, ctx.companyId, txn === "export" ? "4020" : "4000")).id,
    service: (await accountByCode(tx, ctx.companyId, txn === "export" ? "4030" : "4010")).id,
    advance: (await accountByCode(tx, ctx.companyId, SYS.ADVANCES_FROM_CUSTOMERS)).id,
    returns: (await accountByCode(tx, ctx.companyId, SYS.SALES_RETURNS)).id,
  };
  return input.lines.map((l, i) => {
    const item = l.itemId ? itemMap.get(l.itemId) : undefined;
    if (l.itemId) assert(item, `Line ${i + 1}: item not found.`);
    const kind = l.kind ?? item?.kind;
    assert(kind, `Line ${i + 1}: choose goods or service.`);
    assert(l.description?.trim() || item?.name, `Line ${i + 1}: a description is required.`);
    const qty = D(l.quantity), price = D(l.unitPrice);
    assert(qty.gt(0), `Line ${i + 1}: quantity must be greater than zero.`);
    assert(price.gte(0), `Line ${i + 1}: price cannot be negative.`);
    const accountId = l.accountId ?? (txn === "advance" ? defaults.advance
      : docType === "credit_note" ? defaults.returns
      : item?.revenueAccountId ?? (kind === "goods" ? defaults.goods : defaults.service));
    const retail = l.retailPrice ?? item?.retailPrice ?? null;
    return {
      itemId: item?.id ?? null, description: (l.description?.trim() || item!.name), kind,
      taxCategory: l.taxCategory ?? item?.taxCategory ?? "standard", taxCodeOverride: item?.taxCodeOverride ?? null,
      hsCode: l.hsCode ?? item?.hsCode ?? null, uom: l.uom ?? item?.uom ?? null,
      quantity: qty.toFixed(4), unitPrice: price.toFixed(4), retailPrice: retail != null ? D(retail).toFixed(2) : null,
      amount: round2(qty.times(price)).toFixed(2), accountId,
    };
  });
}

/** Run the tax engine over every line. `taxDate` is the original invoice date for notes (same rule version). */
async function computeTaxes(tx: Tx, ctx: Ctx, input: InvoiceInput, lines: ResolvedLine[], taxDate: string) {
  const customer = await getParty(tx, ctx.companyId, input.customerId);
  const codes = await loadTaxCodes(tx, ctx.companyId);
  const placeOfSupply = (input.placeOfSupply ?? customer.province) as Province;
  const raw: { taxes: TaxLineResult[]; notes: string[] }[] = [];
  for (const [i, l] of lines.entries()) {
    try {
      raw.push(determineLineTaxes({
        direction: "sale", date: taxDate, txnType: input.txnType ?? "sale", placeOfSupply, party: taxProfile(customer),
        line: { kind: l.kind, taxCategory: l.taxCategory, taxCodeOverride: l.taxCodeOverride, amount: l.amount, quantity: l.quantity, retailPrice: l.retailPrice },
      }, codes));
    } catch (e) {
      if (e instanceof TaxDeterminationError) throw new DomainError(`Line ${i + 1}: ${e.message}`, "tax");
      throw e;
    }
  }
  const perLine = applyTaxOverrides(raw, input.taxOverrides, input.taxOverrideReason);
  const subtotal = sum(lines.map((l) => l.amount));
  const taxTotal = sum(perLine.flatMap((p) => p.taxes.map((t) => t.amount)));
  return { customer, placeOfSupply, perLine, subtotal, taxTotal, total: subtotal.plus(taxTotal) };
}

async function originalFor(tx: Tx, ctx: Ctx, input: InvoiceInput) {
  const docType = input.docType ?? "invoice";
  if (docType === "invoice") return null;
  assert(input.originalInvoiceId, "Credit and debit notes must reference the original invoice.");
  const [orig] = await tx.select().from(arInvoices).where(and(eq(arInvoices.id, input.originalInvoiceId), eq(arInvoices.companyId, ctx.companyId)));
  assert(orig && orig.docType === "invoice" && orig.status === "posted", "The original must be a posted invoice.");
  assert(orig.customerId === input.customerId, "The note must be for the same customer as the original invoice.");
  return orig;
}

/** Preview totals and tax lines without saving anything (used by the invoice form). */
export async function previewInvoice(ctx: Ctx, input: InvoiceInput) {
  return ctx.db.transaction(async (tx) => {
    const orig = await originalFor(tx, ctx, input);
    const lines = await resolveLines(tx, ctx, { ...input, txnType: orig?.txnType ?? input.txnType });
    const r = await computeTaxes(tx, ctx, { ...input, txnType: orig?.txnType ?? input.txnType }, lines, orig?.invoiceDate ?? input.invoiceDate);
    return {
      lines, subtotal: r.subtotal.toFixed(2), taxTotal: r.taxTotal.toFixed(2), total: r.total.toFixed(2),
      taxes: r.perLine.map((p, i) => p.taxes.map((t) => ({ line: i + 1, code: t.taxCode.code, version: t.taxCode.version, jurisdiction: t.jurisdiction, taxType: t.taxType, base: t.baseAmount, rate: t.rate, amount: t.amount, autoAmount: t.autoAmount, overridden: t.overridden, reasons: t.reasons }))).flat(),
      notes: r.perLine.flatMap((p, i) => p.notes.map((n) => `Line ${i + 1}: ${n}`)),
    };
  });
}

async function writeDraft(tx: Tx, ctx: Ctx, input: InvoiceInput, existingId?: number) {
  const docType = input.docType ?? "invoice";
  const orig = await originalFor(tx, ctx, input);
  const effective = { ...input, txnType: orig?.txnType ?? input.txnType ?? "sale" };
  const lines = await resolveLines(tx, ctx, effective);
  const r = await computeTaxes(tx, ctx, effective, lines, orig?.invoiceDate ?? input.invoiceDate);
  const values = {
    docType, txnType: effective.txnType, customerId: input.customerId, invoiceDate: input.invoiceDate,
    dueDate: input.dueDate || addDays(input.invoiceDate, r.customer.paymentTermsDays),
    placeOfSupply: r.placeOfSupply, locationId: input.locationId ?? null, departmentId: input.departmentId ?? null, projectId: input.projectId ?? null,
    originalInvoiceId: orig?.id ?? null, goodsMoved: input.goodsMoved ?? docType !== "debit_note", reference: input.reference ?? null, notes: input.notes ?? null,
    subtotal: r.subtotal.toFixed(2), taxTotal: r.taxTotal.toFixed(2), total: r.total.toFixed(2),
    taxOverrides: effectiveOverrides(r.perLine), taxOverrideReason: effectiveOverrides(r.perLine) ? input.taxOverrideReason?.trim() ?? null : null,
  };
  let id = existingId;
  if (id) {
    await tx.update(arInvoices).set(values).where(eq(arInvoices.id, id));
    await tx.delete(arInvoiceLines).where(eq(arInvoiceLines.invoiceId, id));
  } else {
    const fy = await fiscalYearForDate(tx, ctx.companyId, input.invoiceDate);
    const number = await nextNumber(tx, ctx.companyId, docType === "invoice" ? "ar_invoice" : docType === "credit_note" ? "ar_credit_note" : "ar_debit_note", fy.taxYear);
    [{ id }] = await tx.insert(arInvoices).values({ ...values, companyId: ctx.companyId, number, createdBy: ctx.userId, status: "draft" }).returning({ id: arInvoices.id });
  }
  await tx.insert(arInvoiceLines).values(lines.map((l, i) => ({
    invoiceId: id!, lineNo: i + 1, itemId: l.itemId, description: l.description, kind: l.kind, taxCategory: l.taxCategory,
    hsCode: l.hsCode, uom: l.uom, quantity: l.quantity, unitPrice: l.unitPrice, retailPrice: l.retailPrice, amount: l.amount, accountId: l.accountId,
  })));
  return id!;
}

export async function createInvoice(ctx: Ctx, input: InvoiceInput) {
  requirePermission(ctx, "ar.post");
  try {
    return await ctx.db.transaction(async (tx) => {
      const id = await writeDraft(tx, ctx, input);
      await audit(tx, ctx, { entity: "ar_invoice", entityId: id, action: "create", newValues: input });
      return id;
    });
  } catch (e) { translateDbError(e); }
}

export async function updateDraftInvoice(ctx: Ctx, id: number, input: InvoiceInput) {
  requirePermission(ctx, "ar.post");
  return ctx.db.transaction(async (tx) => {
    const [inv] = await tx.select().from(arInvoices).where(and(eq(arInvoices.id, id), eq(arInvoices.companyId, ctx.companyId)));
    assert(inv, "Invoice not found.");
    assert(inv.status === "draft", "Only draft invoices can be edited. Use a credit or debit note to correct a posted invoice.");
    await writeDraft(tx, ctx, input, id);
    const [after] = await tx.select().from(arInvoices).where(eq(arInvoices.id, id));
    await audit(tx, ctx, { entity: "ar_invoice", entityId: id, action: "update", oldValues: inv, newValues: { ...after, lines: input.lines } });
  });
}

/** Post: freeze tax lines with their rule version, post the GL journal, queue the e-invoice. */
export async function postInvoice(ctx: Ctx, id: number) {
  requirePermission(ctx, "ar.post");
  try {
    return await ctx.db.transaction(async (tx) => {
      const [inv] = await tx.select().from(arInvoices).where(and(eq(arInvoices.id, id), eq(arInvoices.companyId, ctx.companyId)));
      assert(inv, "Invoice not found.");
      assert(inv.status === "draft", `Invoice ${inv.number} is already ${inv.status}.`);
      const dbLines = await tx.select().from(arInvoiceLines).where(eq(arInvoiceLines.invoiceId, id)).orderBy(arInvoiceLines.lineNo);
      const input: InvoiceInput = { ...inv, lines: [] };
      const orig = await originalFor(tx, ctx, input);
      const itemRows = await tx.select().from(items).where(eq(items.companyId, ctx.companyId));
      const overrides = new Map(itemRows.map((i) => [i.id, i.taxCodeOverride]));
      const lines: ResolvedLine[] = dbLines.map((l) => ({ ...l, taxCodeOverride: l.itemId ? overrides.get(l.itemId) ?? null : null }));
      const r = await computeTaxes(tx, ctx, input, lines, orig?.invoiceDate ?? inv.invoiceDate);
      const period = await openPeriodForDate(tx, ctx.companyId, inv.invoiceDate);
      const jurisdictions = [...new Set(r.perLine.flatMap((p) => p.taxes.map((t) => t.jurisdiction)))];
      await assertTaxPeriodsOpen(tx, ctx.companyId, period.id, jurisdictions);

      if (orig && inv.docType === "credit_note") {
        const notes = await tx.select().from(arInvoices).where(and(eq(arInvoices.originalInvoiceId, orig.id), eq(arInvoices.docType, "credit_note"), eq(arInvoices.status, "posted")));
        const credited = sum(notes.map((n) => n.total));
        assert(credited.plus(r.total).lte(D(orig.total)), `Credit notes would exceed the original invoice ${orig.number} (${orig.total}).`);
      }

      assert(inv.docType === "credit_note" || !r.customer.onHold, `${r.customer.legalName} is on credit hold: ${r.customer.holdReason ?? "no reason given"}. Release the hold in Collections first.`);
      // Customer credit limit check (invoices and debit notes).
      if (inv.docType !== "credit_note" && r.customer.creditLimit) {
        const open = await tx.select().from(arInvoices).where(and(eq(arInvoices.customerId, inv.customerId), eq(arInvoices.status, "posted")));
        const exposure = sum(open.map((o) => (o.docType === "credit_note" ? D(o.total).neg() : D(o.total).minus(o.amountPaid))));
        assert(exposure.plus(r.total).lte(D(r.customer.creditLimit)),
          `Posting would take ${r.customer.legalName} over its credit limit of ${r.customer.creditLimit}.`);
      }

      // Persist one tax row per tax per line (never recomputed later).
      const taxRows = r.perLine.flatMap((p, i) => p.taxes.map((t) => ({ t, line: dbLines[i] })));
      if (taxRows.length) {
        await tx.insert(documentTaxLines).values(taxRows.map(({ t, line }) => ({
          companyId: ctx.companyId, docType: "ar_invoice", docId: id, docLineId: line.id,
          taxCodeId: t.taxCode.id, taxCode: t.taxCode.code, ruleVersion: t.taxCode.version, taxType: t.taxType, jurisdiction: t.jurisdiction,
          taxCategory: t.taxCategory, baseAmount: t.baseAmount, rate: t.rate, amount: t.amount, creditable: false, isReverseCharge: false,
          accountId: t.taxCode.outputAccountId!, reasons: t.reasons,
        })));
      }

      // Journal: invoice/debit note = Dr AR, Cr revenue, Cr output tax. Credit note = mirror image.
      const sign = inv.docType === "credit_note" ? -1 : 1;
      const side = (amt: string, natural: "dr" | "cr") => {
        const dr = (natural === "dr") === (sign === 1);
        return dr ? { debit: amt } : { credit: amt };
      };
      const seg = { locationId: inv.locationId, departmentId: inv.departmentId };
      const ar = await accountByCode(tx, ctx.companyId, SYS.AR_CONTROL);
      const jl: JournalLineInput[] = [
        { accountId: ar.id, ...side(r.total.toFixed(2), "dr"), partyId: inv.customerId, description: `${r.customer.legalName} ${inv.number}`, ...seg },
        ...lines.map((l) => ({ accountId: l.accountId, ...side(l.amount, "cr"), description: l.description, partyId: inv.customerId, ...seg })),
        ...taxRows.filter(({ t }) => D(t.amount).gt(0)).map(({ t }) => ({
          accountId: t.taxCode.outputAccountId!, ...side(t.amount, "cr"), taxType: t.taxType, jurisdiction: t.jurisdiction,
          description: `${t.taxCode.code} v${t.taxCode.version} @ ${D(t.rate).toString()}%`, partyId: inv.customerId, ...seg,
        })),
      ];
      // Goods kept in stock leave at cost (Dr cost of sales, Cr stock), or come back at the cost they left at.
      const doc = { docType: "ar_invoice" as const, docId: id, docNo: inv.number };
      if (inv.goodsMoved && inv.txnType !== "advance") {
        const isReturn = inv.docType === "credit_note";
        const earlier = isReturn ? await tx.select({ id: arInvoices.id }).from(arInvoices).where(and(eq(arInvoices.originalInvoiceId, orig!.id), eq(arInvoices.docType, "credit_note"), eq(arInvoices.status, "posted"))) : [];
        jl.push(...await salesStock(tx, ctx, { doc, date: inv.invoiceDate, lines, seg: { ...seg, partyId: inv.customerId }, returnsOf: isReturn ? orig : null, returnedOn: earlier.map((e) => e.id) }));
      }
      const label = inv.docType === "invoice" ? "Invoice" : inv.docType === "credit_note" ? "Credit note" : "Debit note";
      const j = await postSystemJournal(tx, ctx, {
        journalDate: inv.invoiceDate, source: "ar", description: `${label} ${inv.number} — ${r.customer.legalName}`,
        sourceDocType: "ar_invoice", sourceDocId: id, sourceDocNo: inv.number, projectId: inv.projectId, lines: jl,
      });
      await linkJournal(tx, doc, j.id);
      await tx.update(arInvoices).set({
        status: "posted", journalId: j.id, postedBy: ctx.userId, postedAt: new Date(),
        subtotal: r.subtotal.toFixed(2), taxTotal: r.taxTotal.toFixed(2), total: r.total.toFixed(2),
        buyerSnapshot: partySnapshot(r.customer), einvoiceStatus: "pending",
      }).where(eq(arInvoices.id, id));
      // A credit note reduces what is still owed on the original invoice.
      if (orig && inv.docType === "credit_note") {
        await tx.update(arInvoices).set({ amountPaid: D(orig.amountPaid).plus(r.total).toFixed(2) }).where(eq(arInvoices.id, orig.id));
      }
      await audit(tx, ctx, { entity: "ar_invoice", entityId: id, action: "post", newValues: { journal: j.number, total: r.total.toFixed(2) } });
      return { journalId: j.id, journalNumber: j.number };
    });
  } catch (e) { translateDbError(e); }
}

/**
 * Cancel a posted invoice that FBR/SRB has NOT accepted: the journal is reversed. Accepted invoices
 * cannot be cancelled here — issue a credit note (PDF §2.2 "never allow silent edits").
 */
export async function cancelInvoice(ctx: Ctx, id: number, reason: string, date?: string) {
  requirePermission(ctx, "ar.post");
  assert(reason?.trim(), "A reason is required.");
  try {
    return await ctx.db.transaction(async (tx) => {
      const [inv] = await tx.select().from(arInvoices).where(and(eq(arInvoices.id, id), eq(arInvoices.companyId, ctx.companyId)));
      assert(inv, "Invoice not found.");
      if (inv.status === "draft") {
        await tx.delete(arInvoices).where(eq(arInvoices.id, id));
        await audit(tx, ctx, { entity: "ar_invoice", entityId: id, action: "discard", oldValues: { number: inv.number }, reason });
        return;
      }
      assert(inv.status === "posted", "Invoice is already cancelled.");
      assert(!["accepted", "submitted"].includes(inv.einvoiceStatus),
        `Invoice ${inv.number} has been ${inv.einvoiceStatus} by the tax authority. Issue a credit note instead.`);
      assert(D(inv.amountPaid).isZero(), "Invoice has receipts or credit notes allocated. Reverse those first.");
      const rev = await reverseJournalTx(tx, ctx, inv.journalId!, date ?? inv.invoiceDate, `Cancel ${inv.number}: ${reason}`);
      await undoMoves(tx, ctx, { docType: "ar_invoice", docId: id, docNo: inv.number }, date ?? inv.invoiceDate, rev.id);
      await tx.update(arInvoices).set({ status: "cancelled", einvoiceStatus: "cancelled" }).where(eq(arInvoices.id, id));
      await audit(tx, ctx, { entity: "ar_invoice", entityId: id, action: "cancel", reason });
    });
  } catch (e) { translateDbError(e); }
}

export async function getInvoice(ctx: Ctx, id: number) {
  const [inv] = await ctx.db.select().from(arInvoices).where(and(eq(arInvoices.id, id), eq(arInvoices.companyId, ctx.companyId)));
  if (!inv) return null;
  const lines = await ctx.db.select({ line: arInvoiceLines, account: accounts }).from(arInvoiceLines)
    .innerJoin(accounts, eq(accounts.id, arInvoiceLines.accountId)).where(eq(arInvoiceLines.invoiceId, id)).orderBy(arInvoiceLines.lineNo);
  const taxes = await ctx.db.select().from(documentTaxLines)
    .where(and(eq(documentTaxLines.companyId, ctx.companyId), eq(documentTaxLines.docType, "ar_invoice"), eq(documentTaxLines.docId, id)));
  return { invoice: inv, lines, taxes };
}
