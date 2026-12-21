import { and, eq } from "drizzle-orm";
import { accounts, companies, parties } from "@/db/schema";
import type { Tx } from "@/db/client";
import { DomainError } from "./errors";
import type { PartyTaxProfile } from "../tax/engine";

/** System account codes from the asani.io chart (PDF Part III). Change here if a customer renumbers. */
export const SYS = {
  AR_CONTROL: "1100",
  AP_CONTROL: "2010",
  ADVANCE_TAX_FROM_CUSTOMERS: "1240",
  ST_REFUNDABLE: "1230",
  ST_OUTPUT_GOODS: "2100",
  ST_PAYABLE_NET: "2130",
  REVERSE_CHARGE_PAYABLE: "2200",
  ADVANCES_FROM_CUSTOMERS: "2030",
  NON_CREDITABLE_TAX: "5070",
  SALES_RETURNS: "4040",
} as const;

export async function accountByCode(tx: Tx, companyId: number, code: string) {
  const [a] = await tx.select().from(accounts).where(and(eq(accounts.companyId, companyId), eq(accounts.code, code)));
  if (!a) throw new DomainError(`System account ${code} is missing from the chart of accounts.`, "config");
  return a;
}

export async function getCompany(tx: Tx, companyId: number) {
  const [c] = await tx.select().from(companies).where(eq(companies.id, companyId));
  if (!c) throw new DomainError("Company not found.", "not_found");
  return c;
}

export async function getParty(tx: Tx, companyId: number, id: number) {
  const [p] = await tx.select().from(parties).where(and(eq(parties.id, id), eq(parties.companyId, companyId)));
  if (!p) throw new DomainError("Customer/vendor not found.", "not_found");
  return p;
}

export function taxProfile(p: typeof parties.$inferSelect): PartyTaxProfile {
  return {
    isSalesTaxRegistered: p.isSalesTaxRegistered,
    provincialRegNo: p.provincialRegNo,
    atlStatus: p.atlStatus,
    isNonResident: p.isNonResident,
    onSimulatedInvoiceRegister: p.onSimulatedInvoiceRegister,
  };
}

/** Registration data frozen onto a document at posting time. */
export function partySnapshot(p: typeof parties.$inferSelect) {
  return {
    legalName: p.legalName, registrationType: p.registrationType, ntn: p.ntn, strn: p.strn, cnic: p.cnic,
    provincialAuthority: p.provincialAuthority, provincialRegNo: p.provincialRegNo, province: p.province,
    isSalesTaxRegistered: p.isSalesTaxRegistered, atlStatus: p.atlStatus, atlCheckedOn: p.atlCheckedOn,
    isNonResident: p.isNonResident, onSimulatedInvoiceRegister: p.onSimulatedInvoiceRegister,
  };
}

export const addDays = (date: string, days: number) =>
  new Date(Date.parse(date + "T00:00:00Z") + days * 86400000).toISOString().slice(0, 10);
