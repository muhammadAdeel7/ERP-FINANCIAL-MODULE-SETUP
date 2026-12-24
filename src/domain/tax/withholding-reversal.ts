/** When a payment or receipt is reversed, its lines in the withholding register are mirrored, never deleted. */
import { and, eq } from "drizzle-orm";
import { withholdingEntries } from "@/db/schema";
import type { Tx } from "@/db/client";
import type { Ctx } from "../core/context";
import { assert } from "../core/errors";
import { D } from "../money";
import { openPeriodForDate } from "../gl/periods";

export async function reverseWithholding(tx: Tx, ctx: Ctx, of: { paymentId: number } | { receiptId: number }, date: string) {
  const match = "paymentId" in of ? eq(withholdingEntries.paymentId, of.paymentId) : eq(withholdingEntries.receiptId, of.receiptId);
  const rows = await tx.select().from(withholdingEntries).where(and(eq(withholdingEntries.companyId, ctx.companyId), match));
  if (!rows.length) return;
  assert(!rows.some((r) => r.challanNo), "The tax withheld on this has already been deposited, so it cannot be reversed. Settle the difference with the supplier instead.");
  const period = await openPeriodForDate(tx, ctx.companyId, date);
  await tx.insert(withholdingEntries).values(rows.map(({ id: _id, createdAt: _at, ...r }) => ({ ...r, entryDate: date, periodId: period.id, baseAmount: D(r.baseAmount).neg().toFixed(2), amount: D(r.amount).neg().toFixed(2) })));
}
