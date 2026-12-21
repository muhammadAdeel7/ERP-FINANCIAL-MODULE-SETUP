/**
 * Tax and Compliance Engine — per-line tax determination (PDF §12.2).
 *
 * Pure functions only: no database access. Callers load the effective tax codes and party data,
 * call `determineLineTaxes`, and store every resulting line with its code + version so a later
 * rate change never rewrites history.
 *
 * Decisions made per line:
 *   1. Jurisdiction   goods → FBR; services → province of supply (SRB, PRA, KPRA, BRA, ICT)
 *   2. Taxability     standard / reduced / zero-rated / exempt / retail-price (Third Schedule)
 *   3. Further tax    sales of taxable goods to unregistered or inactive buyers
 *   4. Creditability  claimable, blocked (supplier inactive / on simulated-invoice register),
 *                     or restricted (reduced-rate provincial services tax)
 *   5. Reverse charge services received from non-residents
 * Withholding (decision 5 in the PDF) is computed at payment time by `computeWithholding`.
 *
 * All rates live in the tax_codes table; nothing here hard-codes a percentage.
 */
import { D, pct, round2, type Decimal } from "../money";

export type Jurisdiction = "FBR" | "SRB" | "PRA" | "KPRA" | "BRA" | "ICT";
export type Province = "sindh" | "punjab" | "kp" | "balochistan" | "ict" | "gb" | "ajk" | "foreign";
export type TaxCategory = "standard" | "reduced" | "zero_rated" | "exempt" | "retail_price" | "special_procedure";
export type TaxType = "sales_tax" | "further_tax" | "extra_tax" | "fed" | "services_tax" | "st_withholding" | "income_tax_wht" | "advance_tax";
export type SupplyKind = "goods" | "service";
export type SaleTxnType = "sale" | "exempt" | "advance" | "export";

export interface TaxCodeRow {
  id: number;
  code: string;
  version: number;
  name: string;
  jurisdiction: Jurisdiction;
  taxType: TaxType;
  appliesTo: SupplyKind;
  taxCategory: TaxCategory;
  rate: string;
  inputCreditable: boolean;
  outputAccountId: number | null;
  inputAccountId: number | null;
  effectiveFrom: string;
  effectiveTo: string | null;
  isActive: boolean;
}

export interface PartyTaxProfile {
  isSalesTaxRegistered: boolean; // holds an FBR STRN
  provincialRegNo: string | null; // SRB/PRA/... registration for services
  atlStatus: "active" | "inactive" | "unknown";
  isNonResident: boolean;
  onSimulatedInvoiceRegister: boolean;
}

export interface LineInput {
  kind: SupplyKind;
  taxCategory: TaxCategory;
  taxCodeOverride?: string | null;
  amount: Decimal.Value; // net line value (qty × price)
  quantity: Decimal.Value;
  retailPrice?: Decimal.Value | null; // per-unit printed retail price (Third Schedule)
}

export interface DetermineInput {
  direction: "sale" | "purchase";
  date: string;
  txnType?: SaleTxnType; // sales only
  placeOfSupply: Province;
  party: PartyTaxProfile;
  line: LineInput;
}

/** How the tax amount should hit the ledger. */
export type AccountRole = "output" | "input" | "non_creditable" | "reverse_charge";

export interface TaxLineResult {
  taxCode: TaxCodeRow;
  taxType: TaxType;
  jurisdiction: Jurisdiction;
  taxCategory: TaxCategory;
  baseAmount: string;
  rate: string;
  amount: string;
  creditable: boolean;
  isReverseCharge: boolean;
  accountRole: AccountRole;
  reasons: string[];
}

export interface DetermineResult {
  taxes: TaxLineResult[];
  /** Notes that did not produce a tax line (e.g. "supplier not registered: no sales tax charged"). */
  notes: string[];
}

export const PROVINCE_AUTHORITY: Record<Province, Jurisdiction | null> = {
  sindh: "SRB", punjab: "PRA", kp: "KPRA", balochistan: "BRA", ict: "ICT", gb: null, ajk: null, foreign: null,
};

export class TaxDeterminationError extends Error {}

export function isEffective(c: TaxCodeRow, date: string) {
  return c.isActive && c.effectiveFrom <= date && (!c.effectiveTo || c.effectiveTo >= date);
}

/** Highest version of a code effective on `date`. */
export function findByCode(codes: TaxCodeRow[], code: string, date: string): TaxCodeRow | undefined {
  return codes.filter((c) => c.code === code && isEffective(c, date)).sort((a, b) => b.version - a.version)[0];
}

function findCode(codes: TaxCodeRow[], q: { jurisdiction: Jurisdiction; taxType: TaxType; appliesTo: SupplyKind; taxCategory: TaxCategory }, date: string) {
  const hits = codes
    .filter((c) => c.jurisdiction === q.jurisdiction && c.taxType === q.taxType && c.appliesTo === q.appliesTo &&
      c.taxCategory === q.taxCategory && isEffective(c, date))
    .sort((a, b) => b.version - a.version || b.effectiveFrom.localeCompare(a.effectiveFrom));
  return hits[0];
}

function effectiveCategory(input: DetermineInput): { cat: TaxCategory; why?: string } {
  if (input.direction === "sale" && input.txnType === "export") return { cat: "zero_rated", why: "export → zero-rated" };
  if (input.direction === "sale" && input.txnType === "exempt") return { cat: "exempt", why: "exempt supply" };
  return { cat: input.line.taxCategory };
}

function taxBase(line: LineInput, cat: TaxCategory): { base: Decimal; why?: string } {
  if (cat === "retail_price") {
    if (line.retailPrice == null || D(line.retailPrice).lte(0)) {
      throw new TaxDeterminationError("Third Schedule (retail-price) items need a printed retail price.");
    }
    return { base: round2(D(line.retailPrice).times(D(line.quantity))), why: "Third Schedule: taxed on printed retail price × quantity" };
  }
  return { base: round2(line.amount) };
}

function makeLine(code: TaxCodeRow, base: Decimal, role: AccountRole, creditable: boolean, reasons: string[], cat: TaxCategory, reverse = false): TaxLineResult {
  return {
    taxCode: code, taxType: code.taxType, jurisdiction: code.jurisdiction, taxCategory: cat,
    baseAmount: base.toFixed(2), rate: D(code.rate).toFixed(4), amount: pct(base, code.rate).toFixed(2),
    creditable, isReverseCharge: reverse, accountRole: role, reasons,
  };
}

export function determineLineTaxes(input: DetermineInput, codes: TaxCodeRow[]): DetermineResult {
  const { line, party, direction, date } = input;
  const notes: string[] = [];
  const taxes: TaxLineResult[] = [];
  const { cat, why: catWhy } = effectiveCategory(input);
  const reasonsBase = catWhy ? [catWhy] : [];

  // 1. Jurisdiction
  let j: Jurisdiction;
  if (line.kind === "goods") {
    j = "FBR";
  } else {
    const auth = PROVINCE_AUTHORITY[input.placeOfSupply];
    if (!auth) {
      notes.push(`No provincial services tax authority configured for place of supply "${input.placeOfSupply}".`);
      return { taxes, notes };
    }
    j = auth;
  }
  const mainType: TaxType = line.kind === "goods" ? "sales_tax" : "services_tax";

  // Purchases: an unregistered supplier cannot charge sales tax (but non-residents trigger reverse charge).
  const reverseCharge = direction === "purchase" && line.kind === "service" && party.isNonResident;
  if (direction === "purchase" && !reverseCharge) {
    const registered = line.kind === "goods" ? party.isSalesTaxRegistered : !!party.provincialRegNo;
    if (!registered) {
      notes.push(line.kind === "goods"
        ? "Supplier has no STRN: no sales tax charged on goods."
        : `Supplier has no ${j} registration: no services tax charged.`);
      return { taxes, notes };
    }
  }

  // 2. Taxability → main tax code
  let code: TaxCodeRow | undefined;
  if (line.taxCodeOverride && cat === line.taxCategory) {
    code = findByCode(codes, line.taxCodeOverride, date);
    if (!code) throw new TaxDeterminationError(`Tax code ${line.taxCodeOverride} is not effective on ${date}.`);
  } else {
    code = findCode(codes, { jurisdiction: j, taxType: mainType, appliesTo: line.kind, taxCategory: cat }, date);
  }
  if (!code) {
    if (cat === "exempt" || cat === "zero_rated") {
      notes.push(`${cat === "exempt" ? "Exempt" : "Zero-rated"} ${line.kind}: no ${j} tax.`);
      return { taxes, notes };
    }
    throw new TaxDeterminationError(`No ${j} ${mainType.replace("_", " ")} code for ${cat} ${line.kind} effective on ${date}.`);
  }
  const { base, why: baseWhy } = taxBase(line, cat);
  const reasons = [...reasonsBase, `${j} ${code.name} @ ${D(code.rate).toString()}%`];
  if (baseWhy) reasons.push(baseWhy);

  if (direction === "sale") {
    taxes.push(makeLine(code, base, "output", false, reasons, cat));

    // 3. Further tax on taxable goods supplied to unregistered / inactive buyers
    const taxableGoods = line.kind === "goods" && (cat === "standard" || cat === "reduced") && input.txnType !== "export";
    const buyerOutside = !party.isSalesTaxRegistered || party.atlStatus === "inactive";
    if (taxableGoods && buyerOutside) {
      const ft = findCode(codes, { jurisdiction: "FBR", taxType: "further_tax", appliesTo: "goods", taxCategory: "standard" }, date);
      if (ft) {
        taxes.push(makeLine(ft, round2(line.amount), "output", false,
          [`Buyer ${!party.isSalesTaxRegistered ? "not registered" : "inactive on ATL"} → further tax @ ${D(ft.rate).toString()}%`], cat));
      } else {
        notes.push("Buyer is unregistered/inactive but no further-tax code is effective.");
      }
    }
    return { taxes, notes };
  }

  // 4. Purchases: creditability
  const blocks: string[] = [];
  if (!code.inputCreditable) blocks.push(cat === "reduced" ? "reduced-rate tax is not creditable (input restricted to standard rate)" : `${code.code} is not creditable`);
  if (!reverseCharge && party.atlStatus === "inactive") blocks.push("supplier is inactive on the ATL");
  if (party.onSimulatedInvoiceRegister) blocks.push("supplier is on FBR's simulated-invoice register");
  const creditable = blocks.length === 0 && D(code.rate).gt(0);
  if (blocks.length) reasons.push(`Input not creditable: ${blocks.join("; ")}`);

  if (reverseCharge) {
    reasons.push("Service from a non-resident → reverse charge: recipient pays the services tax");
    taxes.push(makeLine(code, base, "reverse_charge", creditable, reasons, cat, true));
  } else {
    taxes.push(makeLine(code, base, creditable ? "input" : "non_creditable", creditable, reasons, cat));
  }
  return { taxes, notes };
}

// ───────────────────────────── Withholding ─────────────────────────────
export interface WhtRateRow {
  payeeType: "company" | "aop" | "individual";
  rateAtl: string;
  rateNonAtl: string;
  effectiveFrom: string;
  effectiveTo: string | null;
}

export interface WhtCategoryRow {
  id: number;
  code: string;
  name: string;
  section: string;
  taxType: TaxType;
  base: "excl_sales_tax" | "incl_sales_tax" | "sales_tax_amount";
  payableAccountId: number;
}

export interface WhtResult {
  category: WhtCategoryRow;
  baseAmount: string;
  rate: string;
  amount: string;
  atlStatusUsed: "active" | "inactive" | "unknown";
  reasons: string[];
}

/**
 * Withholding on a payment. `gross` = payable being settled (incl. sales tax), `salesTax` = the sales-tax
 * part of it. Payees not confirmed active on the ATL are charged the non-ATL rate (conservative default).
 */
export function computeWithholding(
  category: WhtCategoryRow, rates: WhtRateRow[], payee: { registrationType: "company" | "aop" | "individual"; atlStatus: "active" | "inactive" | "unknown" },
  date: string, gross: Decimal.Value, salesTax: Decimal.Value,
): WhtResult {
  const rateRow = rates
    .filter((r) => r.payeeType === payee.registrationType && r.effectiveFrom <= date && (!r.effectiveTo || r.effectiveTo >= date))
    .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0];
  if (!rateRow) throw new TaxDeterminationError(`No ${category.code} withholding rate for a ${payee.registrationType} payee on ${date}.`);
  const active = payee.atlStatus === "active";
  const rate = active ? rateRow.rateAtl : rateRow.rateNonAtl;
  const g = round2(gross), st = round2(salesTax);
  const base = category.base === "incl_sales_tax" ? g : category.base === "sales_tax_amount" ? st : g.minus(st);
  const reasons = [`${category.section} ${category.name}`, `${payee.registrationType}, ${active ? "on ATL" : payee.atlStatus === "inactive" ? "not on ATL (higher rate)" : "ATL not confirmed → non-ATL rate applied"}`];
  return { category, baseAmount: base.toFixed(2), rate: D(rate).toFixed(4), amount: pct(base, rate).toFixed(2), atlStatusUsed: payee.atlStatus, reasons };
}
