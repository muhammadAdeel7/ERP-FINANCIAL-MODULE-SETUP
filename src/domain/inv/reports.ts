/** Stock on hand, the stock card of one item, age of stock, and profit by item. */
import { and, asc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import { arInvoiceLines, arInvoices, items, journals, locations, stockMoves } from "@/db/schema";
import type { Ctx } from "../core/context";
import { daysBetween } from "../core/dates";
import { D, sum } from "../money";

export async function stockOnHand(ctx: Ctx, asOf: string, locationId?: number | null) {
  const rows = await ctx.db.select({ itemId: stockMoves.itemId, locationId: stockMoves.locationId, qty: sql<string>`sum(${stockMoves.quantity})`, value: sql<string>`sum(${stockMoves.value})` }).from(stockMoves)
    .where(and(eq(stockMoves.companyId, ctx.companyId), lte(stockMoves.moveDate, asOf), locationId ? eq(stockMoves.locationId, locationId) : undefined)).groupBy(stockMoves.itemId, stockMoves.locationId);
  const its = await ctx.db.select().from(items).where(and(eq(items.companyId, ctx.companyId), eq(items.stocked, true))).orderBy(asc(items.code)), locs = await ctx.db.select().from(locations).where(eq(locations.companyId, ctx.companyId));
  const list = its.map((i) => {
    const mine = rows.filter((r) => r.itemId === i.id), at = mine.filter((r) => !D(r.qty).isZero() || !D(r.value).isZero()).map((r) => ({ locationId: r.locationId, location: locs.find((l) => l.id === r.locationId)?.name ?? "", qty: D(r.qty).toString(), value: D(r.value).toFixed(2) }));
    const qty = sum(mine.map((r) => r.qty)), value = sum(mine.map((r) => r.value));
    return { item: i, at, qty: qty.toString(), value: value.toFixed(2), unitCost: qty.gt(0) ? value.div(qty).toFixed(4) : null, low: !locationId && i.isActive && i.reorderLevel != null && qty.lte(i.reorderLevel) };
  });
  return { rows: list, total: sum(list.map((r) => r.value)).toFixed(2) };
}

export async function stockCard(ctx: Ctx, itemId: number, limit = 200) {
  const rows = await ctx.db.select({ m: stockMoves, location: locations.name, journal: journals.number }).from(stockMoves).innerJoin(locations, eq(locations.id, stockMoves.locationId)).leftJoin(journals, eq(journals.id, stockMoves.journalId))
    .where(and(eq(stockMoves.companyId, ctx.companyId), eq(stockMoves.itemId, itemId))).orderBy(asc(stockMoves.moveDate), asc(stockMoves.id));
  let q = D(0), v = D(0);
  const all = rows.map((r) => { q = q.plus(r.m.quantity); v = v.plus(r.m.value); return { ...r, balance: q.toString(), balanceValue: v.toFixed(2) }; });
  return { rows: all.slice(-limit).reverse(), more: all.length > limit };
}

export const AGE_BUCKETS = ["Up to 30 days", "31 to 90", "91 to 180", "Over 180"];
/** What is held is taken to be the newest deliveries, so older stock shows only when it has really stayed. */
export async function stockAge(ctx: Ctx, asOf: string) {
  const held = await stockOnHand(ctx, asOf), moves = await ctx.db.select().from(stockMoves).where(and(eq(stockMoves.companyId, ctx.companyId), lte(stockMoves.moveDate, asOf))), undone = new Set(moves.map((m) => m.reversesId));
  return held.rows.filter((r) => D(r.qty).gt(0)).map((r) => {
    const mine = moves.filter((m) => m.itemId === r.item.id), real = mine.filter((m) => !m.reversesId && !undone.has(m.id));
    // Transfers and goods returned by customers are not new deliveries.
    const ins = real.filter((m) => D(m.quantity).gt(0) && !["transfer", "sale_return"].includes(m.kind)).sort((a, b) => b.moveDate.localeCompare(a.moveDate) || b.id - a.id), b = [D(0), D(0), D(0), D(0)]; let left = D(r.qty);
    for (const m of ins) { if (left.lte(0)) break; const take = left.lt(m.quantity) ? left : D(m.quantity), d = daysBetween(m.moveDate, asOf), i = d <= 30 ? 0 : d <= 90 ? 1 : d <= 180 ? 2 : 3; b[i] = b[i].plus(take); left = left.minus(take); }
    b[3] = b[3].plus(left);
    const lastSale = real.filter((m) => m.kind === "sale").map((m) => m.moveDate).sort().at(-1) ?? null, unit = D(r.value).div(r.qty);
    let rest = D(r.value); const last = b.reduce((k, q, i) => (q.gt(0) ? i : k), 0);
    const values = b.map((q, i) => { if (i === last) return rest.toFixed(2); const v = D(q.times(unit).toFixed(2)); rest = rest.minus(v); return v.toFixed(2); });
    return { item: r.item, qty: r.qty, value: r.value, buckets: values, lastSale, idleDays: lastSale ? daysBetween(lastSale, asOf) : null };
  });
}

/** Sales less credit notes, and the cost that left stock for them. Items not kept in stock have no cost here and are left out. */
export async function itemMargin(ctx: Ctx, from: string, to: string) {
  const s = await ctx.db.select({ itemId: arInvoiceLines.itemId, type: arInvoices.docType, amount: sql<string>`sum(${arInvoiceLines.amount})` }).from(arInvoiceLines).innerJoin(arInvoices, eq(arInvoices.id, arInvoiceLines.invoiceId))
    .where(and(eq(arInvoices.companyId, ctx.companyId), eq(arInvoices.status, "posted"), sql`${arInvoices.txnType} <> 'advance'`, gte(arInvoices.invoiceDate, from), lte(arInvoices.invoiceDate, to),
      // Only sales that took goods out of stock (and notes against them): earlier sales have no cost here and would look like pure profit.
      sql`exists (select 1 from stock_moves m where m.doc_type = 'ar_invoice' and m.item_id = ${arInvoiceLines.itemId} and m.doc_id in (${arInvoices.id}, ${arInvoices.originalInvoiceId}))`)).groupBy(arInvoiceLines.itemId, arInvoices.docType);
  const c = await ctx.db.select({ itemId: stockMoves.itemId, qty: sql<string>`-sum(${stockMoves.quantity})`, cost: sql<string>`-sum(${stockMoves.value})` }).from(stockMoves)
    .where(and(eq(stockMoves.companyId, ctx.companyId), eq(stockMoves.docType, "ar_invoice"), gte(stockMoves.moveDate, from), lte(stockMoves.moveDate, to))).groupBy(stockMoves.itemId);
  if (!c.length) return [];
  const its = await ctx.db.select().from(items).where(inArray(items.id, c.map((x) => x.itemId))).orderBy(asc(items.code));
  return its.map((item) => {
    const x = c.find((y) => y.itemId === item.id)!, sales = sum(s.filter((y) => y.itemId === item.id).map((y) => (y.type === "credit_note" ? D(y.amount).neg() : y.amount))), margin = sales.minus(x.cost);
    return { item, qty: D(x.qty).toString(), sales: sales.toFixed(2), cost: D(x.cost).toFixed(2), margin: margin.toFixed(2), pct: sales.gt(0) ? margin.div(sales).times(100).toFixed(1) : null };
  });
}
