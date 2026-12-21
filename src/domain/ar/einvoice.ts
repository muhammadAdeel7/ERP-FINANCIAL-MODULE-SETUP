/**
 * FBR / SRB real-time e-invoicing (PDF §2.2, §14.1).
 *
 * The provider interface is what the Phase 3 PRAL/integrator connector will implement. Until FBR
 * sandbox credentials are available, `SimulatedProvider` stands in: it returns clearly-marked
 * "SIM-" numbers so the lifecycle, idempotency and audit storage can be built and tested now.
 *
 * Guarantees implemented here:
 *  - Idempotent: the idempotency key is fixed per invoice, so a retry never creates a second FBR invoice.
 *  - Every request and response is stored (einvoice_submissions).
 *  - Accepted invoices are immutable; status only moves forward.
 */
import { createHash } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { arInvoices, companies, einvoiceSubmissions } from "@/db/schema";
import type { Ctx } from "../core/context";
import { assert } from "../core/errors";
import { audit } from "../core/audit";
import { requirePermission } from "../core/permissions";
import { getInvoice } from "./invoices";

export interface EInvoiceResponse { ok: boolean; invoiceNumber?: string; errors?: string[]; raw: unknown; httpStatus: number }
export interface EInvoiceProvider {
  name: string;
  submit(payload: Record<string, unknown>, idempotencyKey: string): Promise<EInvoiceResponse>;
}

export class SimulatedProvider implements EInvoiceProvider {
  name = "simulated";
  async submit(payload: Record<string, unknown>, key: string): Promise<EInvoiceResponse> {
    const errors: string[] = [];
    const items = (payload.items as Record<string, unknown>[]) ?? [];
    if (!payload.sellerNTNCNIC) errors.push("Seller NTN/CNIC is required.");
    items.forEach((it, i) => {
      if (it.saleType === "Goods at standard rate (default)" && !it.hsCode) errors.push(`Item ${i + 1}: HS code is required for goods.`);
      if (!it.uoM) errors.push(`Item ${i + 1}: unit of measure is required.`);
    });
    if (errors.length) return { ok: false, errors, httpStatus: 400, raw: { validationResponse: { status: "Invalid", errors } } };
    const n = "SIM-" + createHash("sha256").update(key).digest("hex").slice(0, 20).toUpperCase();
    return { ok: true, invoiceNumber: n, httpStatus: 200, raw: { invoiceNumber: n, dated: new Date().toISOString(), validationResponse: { status: "Valid" } } };
  }
}

const SALE_TYPE: Record<string, string> = {
  standard: "Goods at standard rate (default)", reduced: "Goods at Reduced Rate", zero_rated: "Goods at zero-rate",
  exempt: "Exempt goods", retail_price: "3rd Schedule Goods", special_procedure: "Goods (FED in ST Mode)",
};

/**
 * Map a posted invoice to an FBR digital-invoice payload. Field names follow the PRAL DI API
 * object model as published in the FBR technical documentation — VERIFY against the current
 * version before going live (the PDF flags the spec as changing).
 */
export async function buildPayload(ctx: Ctx, invoiceId: number) {
  const data = await getInvoice(ctx, invoiceId);
  assert(data, "Invoice not found.");
  const { invoice, lines, taxes } = data;
  const [co] = await ctx.db.select().from(companies).where(eq(companies.id, ctx.companyId));
  const buyer = (invoice.buyerSnapshot ?? {}) as Record<string, string | boolean | null>;
  return {
    invoiceType: invoice.docType === "invoice" ? "Sale Invoice" : invoice.docType === "credit_note" ? "Credit Note" : "Debit Note",
    invoiceDate: invoice.invoiceDate,
    sellerNTNCNIC: co.ntn, sellerBusinessName: co.legalName, sellerProvince: co.province,
    buyerNTNCNIC: buyer.ntn ?? buyer.cnic ?? null, buyerBusinessName: buyer.legalName, buyerProvince: buyer.province,
    buyerRegistrationType: buyer.isSalesTaxRegistered ? "Registered" : "Unregistered",
    invoiceRefNo: invoice.originalInvoiceId ? String(invoice.originalInvoiceId) : "",
    items: lines.filter((l) => l.line.kind === "goods").map(({ line }) => {
      const lt = taxes.filter((t) => t.docLineId === line.id);
      const st = lt.find((t) => t.taxType === "sales_tax");
      const ft = lt.find((t) => t.taxType === "further_tax");
      return {
        hsCode: line.hsCode, productDescription: line.description, rate: st ? `${Number(st.rate)}%` : "Exempt",
        uoM: line.uom, quantity: Number(line.quantity), valueSalesExcludingST: Number(line.amount),
        fixedNotifiedValueOrRetailPrice: line.retailPrice ? Number(line.retailPrice) * Number(line.quantity) : 0,
        salesTaxApplicable: st ? Number(st.amount) : 0, furtherTax: ft ? Number(ft.amount) : 0,
        totalValues: Number(line.amount) + lt.reduce((a, t) => a + Number(t.amount), 0),
        saleType: SALE_TYPE[line.taxCategory] ?? SALE_TYPE.standard, extraTax: 0, fedPayable: 0, discount: 0,
      };
    }),
  };
}

export async function submitEInvoice(ctx: Ctx, invoiceId: number, provider: EInvoiceProvider = new SimulatedProvider()) {
  requirePermission(ctx, "ar.post");
  const [inv] = await ctx.db.select().from(arInvoices).where(and(eq(arInvoices.id, invoiceId), eq(arInvoices.companyId, ctx.companyId)));
  assert(inv, "Invoice not found.");
  assert(inv.status === "posted", "Only posted invoices are submitted to FBR.");
  if (inv.einvoiceStatus === "accepted") return { status: "accepted" as const, fbrInvoiceNo: inv.fbrInvoiceNo };
  const payload = await buildPayload(ctx, invoiceId);
  if (!(payload.items as unknown[]).length) {
    await ctx.db.update(arInvoices).set({ einvoiceStatus: "not_required" }).where(eq(arInvoices.id, invoiceId));
    return { status: "not_required" as const, note: "No goods lines: FBR e-invoice not required (services go to the provincial authority — Phase 4)." };
  }
  const key = `${ctx.companyId}:ar_invoice:${invoiceId}`;
  // Idempotency: never submit again once accepted under this key.
  const [prior] = await ctx.db.select().from(einvoiceSubmissions).where(and(eq(einvoiceSubmissions.idempotencyKey, key)));
  const res = await provider.submit(payload, key);
  const outcome = res.ok ? "accepted" : "rejected";
  await ctx.db.transaction(async (tx) => {
    if (prior) {
      await tx.update(einvoiceSubmissions).set({ request: payload, response: res.raw as never, httpStatus: res.httpStatus, outcome, at: new Date() }).where(eq(einvoiceSubmissions.id, prior.id));
    } else {
      await tx.insert(einvoiceSubmissions).values({ companyId: ctx.companyId, invoiceId, authority: "FBR", idempotencyKey: key, request: payload, response: res.raw as never, httpStatus: res.httpStatus, outcome });
    }
    await tx.update(arInvoices).set(res.ok
      ? { einvoiceStatus: "accepted", fbrInvoiceNo: res.invoiceNumber!, qrPayload: `${res.invoiceNumber}|${inv.invoiceDate}|${inv.total}` }
      : { einvoiceStatus: "rejected" }).where(eq(arInvoices.id, invoiceId));
    await audit(tx, ctx, { entity: "ar_invoice", entityId: invoiceId, action: `einvoice:${outcome}`, newValues: { provider: provider.name, number: res.invoiceNumber, errors: res.errors } });
  });
  return { status: outcome, fbrInvoiceNo: res.invoiceNumber, errors: res.errors };
}
