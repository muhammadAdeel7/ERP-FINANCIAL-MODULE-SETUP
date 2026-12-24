import { and, eq, sql } from "drizzle-orm";
import { sequences } from "@/db/schema";
import type { Tx } from "@/db/client";

export const SERIES = {
  journal: "JV", ar_invoice: "INV", ar_credit_note: "CN", ar_debit_note: "DN",
  ar_receipt: "RCT", ap_bill: "BILL", ap_debit_note: "PDN", ap_credit_note: "PCN", ap_payment: "PAY",
  fa_asset: "FA", bank_transfer: "BT", bank_entry: "BE",
  prepaid: "PRE", deferred_revenue: "DEF", lease: "LSE", loan: "LOAN", deposit: "TDR",
  purchase_order: "PO", goods_receipt: "GRN", expense_claim: "EXP", employee_advance: "ADV",
  stock_doc: "STK", payroll_run: "SAL",
  jv_entry: "JVB", cons_run: "GRP", audit_engagement: "AUD", work_order: "WO", rev_contract: "CON",
} as const;
export type SeriesKey = keyof typeof SERIES;

/** Next gap-free number for a series, e.g. INV-2027-000012 (fiscal/tax year embedded). Row-locked. */
export async function nextNumber(tx: Tx, companyId: number, key: SeriesKey, year: number): Promise<string> {
  const seriesKey = `${key}:${year}`;
  const prefix = SERIES[key];
  await tx.insert(sequences).values({ companyId, key: seriesKey, prefix, nextValue: 1 }).onConflictDoNothing();
  const [row] = await tx
    .update(sequences)
    .set({ nextValue: sql`${sequences.nextValue} + 1` })
    .where(and(eq(sequences.companyId, companyId), eq(sequences.key, seriesKey)))
    .returning({ value: sql<number>`${sequences.nextValue} - 1` });
  return `${prefix}-${year}-${String(row.value).padStart(6, "0")}`;
}
